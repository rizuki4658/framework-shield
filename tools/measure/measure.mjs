// Measures candidate minifiers against the default fingerprint fixtures, so
// that Phase 4 STEP 5 decides on optimizers from evidence:
//
//   pnpm measure:baseline   writes measurements/baseline.json and baseline.md
//   pnpm measure:check      recomputes the deterministic part and compares it
//
// Timings depend on the machine and are recorded separately; the check never
// compares them. See docs/measurements.md.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { minify as cssoMinify, syntax as cssoSyntax } from 'csso'
import { transform as esbuildTransform } from 'esbuild'
import { transform as lightningTransform } from 'lightningcss'
import { minify as terserMinify } from 'terser'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fixturesDir = join(repoRoot, 'tests', 'fingerprint', 'fixtures')
const baselinePath = join(repoRoot, 'measurements', 'baseline.json')
const summaryPath = join(repoRoot, 'measurements', 'baseline.md')

/**
 * The four default fixtures only (decided for Phase 4 STEP 1). Scripts of
 * vue-standalone are classic scripts; the Vite and Nuxt chunks are ES modules.
 */
const FIXTURES = [
  { name: 'vue-standalone', module: false },
  { name: 'vite-spa', module: true },
  { name: 'nuxt-ssr', module: true },
  { name: 'nuxt-generate', module: true },
]

/** Variants used only to count artifacts the optimization pipeline would skip. */
const SOURCE_MAP_FIXTURES = ['vite-spa-sourcemap', 'vite-spa-sourcemap-hidden']

/** A tool or fixture total only counts as meaningful above both thresholds. */
const THRESHOLD = { brotliPercent: 1, brotliBytes: 1024 }
const TIMING_RUNS = 5

const KINDS = new Map([
  ['.js', 'script'],
  ['.mjs', 'script'],
  ['.cjs', 'script'],
  ['.css', 'style'],
  ['.html', 'html'],
  ['.htm', 'html'],
])

const GZIP_OPTIONS = { level: 9 }
const BROTLI_OPTIONS = {
  params: {
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    [constants.BROTLI_PARAM_QUALITY]: 11,
  },
}

// Equivalent settings: legal comments kept, no syntax lowering, no prefixing,
// UTF-8 output. Defaults alone would not be comparable (for example esbuild
// escapes non-ASCII characters by default).
const TERSER_OPTIONS = (module) => ({
  module,
  ecma: 2020,
  compress: { passes: 2 },
  mangle: true,
  format: { comments: 'some' },
})
const ESBUILD_OPTIONS = (module) => ({
  loader: 'js',
  minify: true,
  target: 'esnext',
  charset: 'utf8',
  legalComments: 'inline',
  ...(module ? { format: 'esm' } : {}),
})
const LIGHTNINGCSS_OPTIONS = { minify: true, errorRecovery: false }
const CSSO_OPTIONS = { restructure: true, comments: 'exclamation' }

const TOOLS = {
  script: [
    {
      name: 'terser',
      options: TERSER_OPTIONS,
      async run(code, module) {
        return (await terserMinify(code, TERSER_OPTIONS(module))).code ?? ''
      },
      // Syntax validity: the output parses again with the same tool.
      async validate(code, module) {
        await terserMinify(code, { module, ecma: 2020, compress: false, mangle: false })
      },
    },
    {
      name: 'esbuild',
      options: ESBUILD_OPTIONS,
      async run(code, module) {
        return (await esbuildTransform(code, ESBUILD_OPTIONS(module))).code
      },
      async validate(code, module) {
        await esbuildTransform(code, { loader: 'js', ...(module ? { format: 'esm' } : {}) })
      },
    },
  ],
  style: [
    {
      name: 'lightningcss',
      options: () => LIGHTNINGCSS_OPTIONS,
      run(code, _module, filename) {
        return lightningTransform({
          filename,
          code: Buffer.from(code),
          ...LIGHTNINGCSS_OPTIONS,
        }).code.toString()
      },
      validate(code, _module, filename) {
        lightningTransform({ filename, code: Buffer.from(code), errorRecovery: false })
      },
    },
    {
      name: 'csso',
      options: () => CSSO_OPTIONS,
      run(code) {
        return cssoMinify(code, CSSO_OPTIONS).css
      },
      validate(code) {
        cssoSyntax.parse(code, {
          onParseError(error) {
            throw error
          },
        })
      },
    },
  ],
}

function compareText(a, b) {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

function listFiles(dir) {
  const files = []
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      if (statSync(path).isDirectory()) {
        walk(path)
      } else {
        files.push(relative(dir, path).split(sep).join('/'))
      }
    }
  }
  walk(dir)
  return files.sort(compareText)
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

function sizes(text) {
  const bytes = Buffer.from(text, 'utf8')
  return {
    raw: bytes.length,
    gzip: gzipSync(bytes, GZIP_OPTIONS).length,
    brotli: brotliCompressSync(bytes, BROTLI_OPTIONS).length,
    sha256: sha256(bytes),
  }
}

function percent(part, whole) {
  return whole === 0 ? 0 : Math.round((part / whole) * 10000) / 100
}

function savings(before, after) {
  return {
    raw: before.raw - after.raw,
    gzip: before.gzip - after.gzip,
    brotli: before.brotli - after.brotli,
    brotliPercent: percent(before.brotli - after.brotli, before.brotli),
  }
}

// Static URLs and module specifiers an artifact refers to. A transformation
// must keep this set identical, or it could break how assets load. Only
// URL-safe characters are matched, so a match never spans code between two
// quotes; dynamic paths built with template literals (`${...}`) are not
// compared.
const QUOTED_FILE =
  /["'`]([\w./~@%+-]*\.(?:m?js|css|json|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|wasm)(?:[?#][\w.=&%-]*)?)["'`]/g
const IMPORT_SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*["'`]([\w./~@%#+-]+)["'`]/g
const CSS_URL = /url\(\s*["']?([^"')]+?)["']?\s*\)/g
const CSS_IMPORT = /@import\s+["']([^"']+)["']/g

function references(text, kind) {
  const patterns = kind === 'style' ? [CSS_URL, CSS_IMPORT] : [QUOTED_FILE, IMPORT_SPECIFIER]
  const found = new Set()
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.add(match[1])
    }
  }
  return [...found].sort(compareText)
}

function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

// Read from the installed package: not every tool exports its package.json.
function toolVersion(name) {
  const path = fileURLToPath(new URL(`node_modules/${name}/package.json`, import.meta.url))
  return JSON.parse(readFileSync(path, 'utf8')).version
}

async function median(fn) {
  const runs = []
  for (let i = 0; i < TIMING_RUNS; i += 1) {
    const start = performance.now()
    await fn()
    runs.push(performance.now() - start)
  }
  runs.sort((a, b) => a - b)
  return Math.round((runs[Math.floor(runs.length / 2)] ?? 0) * 100) / 100
}

async function measureArtifact(fixture, path, withTimings, timings) {
  const kind = KINDS.get(extname(path).toLowerCase())
  const text = readFileSync(join(fixturesDir, fixture.name, 'output', path), 'utf8')
  const before = sizes(text)
  const result = { path, kind, before }
  if (kind === 'html' || kind === undefined) {
    return result
  }

  const beforeReferences = references(text, kind)
  result.references = beforeReferences.length
  result.candidates = {}
  for (const tool of TOOLS[kind]) {
    let output
    let error
    try {
      output = await tool.run(text, fixture.module, path)
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
    if (output === undefined) {
      result.candidates[tool.name] = { error }
      continue
    }
    let valid = true
    try {
      await tool.validate(output, fixture.module, path)
    } catch {
      valid = false
    }
    const after = sizes(output)
    result.candidates[tool.name] = {
      after,
      changed: after.sha256 !== before.sha256,
      valid,
      referencesUnchanged: sameList(beforeReferences, references(output, kind)),
      savings: savings(before, after),
    }
    if (withTimings) {
      timings.push({
        fixture: fixture.name,
        path,
        tool: tool.name,
        medianMs: await median(() => tool.run(text, fixture.module, path)),
      })
    }
  }
  return result
}

function totals(artifacts, kind) {
  const ofKind = artifacts.filter((artifact) => artifact.kind === kind)
  const sum = (pick) => ofKind.reduce((total, artifact) => total + pick(artifact), 0)
  const before = {
    raw: sum((a) => a.before.raw),
    gzip: sum((a) => a.before.gzip),
    brotli: sum((a) => a.before.brotli),
  }
  const result = { artifacts: ofKind.length, before }
  if (kind === 'html') {
    return result
  }
  result.candidates = {}
  for (const tool of TOOLS[kind]) {
    const candidates = ofKind.map((artifact) => artifact.candidates[tool.name])
    const failed = candidates.some((candidate) => candidate.after === undefined)
    const after = failed
      ? undefined
      : {
          raw: sum((a) => a.candidates[tool.name].after.raw),
          gzip: sum((a) => a.candidates[tool.name].after.gzip),
          brotli: sum((a) => a.candidates[tool.name].after.brotli),
        }
    const saved = after === undefined ? undefined : savings(before, after)
    result.candidates[tool.name] = {
      after,
      savings: saved,
      allValid: candidates.every((candidate) => candidate.valid === true),
      referencesUnchanged: candidates.every((candidate) => candidate.referencesUnchanged === true),
      gzipRegression: after !== undefined && after.gzip > before.gzip,
      meetsThreshold:
        saved !== undefined &&
        saved.brotli >= THRESHOLD.brotliBytes &&
        saved.brotliPercent >= THRESHOLD.brotliPercent &&
        candidates.every((c) => c.valid === true && c.referencesUnchanged === true),
    }
  }
  return result
}

function sourceMapImpact() {
  return SOURCE_MAP_FIXTURES.map((name) => {
    const files = listFiles(join(fixturesDir, name, 'output'))
    const present = new Set(files)
    const candidates = files.filter((file) =>
      ['script', 'style'].includes(KINDS.get(extname(file))),
    )
    return {
      fixture: name,
      optimizableArtifacts: candidates.length,
      // The optimization pipeline skips artifacts with a sibling source map.
      skippedForSourceMap: candidates.filter((file) => present.has(`${file}.map`)).length,
    }
  })
}

async function measure(withTimings) {
  const timings = []
  const fixtures = []
  for (const fixture of FIXTURES) {
    const dir = join(fixturesDir, fixture.name)
    const artifacts = []
    for (const path of listFiles(join(dir, 'output'))) {
      if (KINDS.has(extname(path).toLowerCase())) {
        artifacts.push(await measureArtifact(fixture, path, withTimings, timings))
      }
    }
    fixtures.push({
      fixture: fixture.name,
      module: fixture.module,
      manifestSha256: sha256(readFileSync(join(dir, 'manifest.json'))),
      artifacts,
      totals: {
        script: totals(artifacts, 'script'),
        style: totals(artifacts, 'style'),
        html: totals(artifacts, 'html'),
      },
    })
  }

  const aggregate = {}
  for (const kind of ['script', 'style']) {
    aggregate[kind] = {}
    for (const tool of TOOLS[kind]) {
      const perFixture = fixtures.map((f) => f.totals[kind].candidates[tool.name])
      aggregate[kind][tool.name] = {
        // Investigated further only if it meets the threshold on at least one
        // default fixture. Not an approval to build an optimizer.
        meetsThresholdOnAnyFixture: perFixture.some((t) => t.meetsThreshold),
        fixturesMeetingThreshold: fixtures
          .filter((f) => f.totals[kind].candidates[tool.name].meetsThreshold)
          .map((f) => f.fixture),
      }
    }
  }

  const deterministic = {
    schemaVersion: 1,
    environment: {
      // Compressed sizes depend on the zlib and brotli builds of Node.js.
      node: process.versions.node,
      zlib: process.versions.zlib,
      brotli: process.versions.brotli,
    },
    tools: Object.fromEntries(
      [...TOOLS.script, ...TOOLS.style].map((tool) => [
        tool.name,
        {
          version: toolVersion(tool.name),
          options: { script: tool.options(false), module: tool.options(true) },
        },
      ]),
    ),
    compression: { gzip: GZIP_OPTIONS, brotli: { mode: 'text', quality: 11 } },
    threshold: THRESHOLD,
    fixtures,
    aggregate,
    sourceMapImpact: sourceMapImpact(),
  }
  return { deterministic, timings }
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`
}

function summary({ deterministic }) {
  const lines = [
    '# Baseline measurement',
    '',
    'Generated by `pnpm measure:baseline` from `measurements/baseline.json`. Do not edit.',
    `Node.js ${deterministic.environment.node} (zlib ${deterministic.environment.zlib}, brotli ${deterministic.environment.brotli}).`,
    `Threshold: at least ${String(THRESHOLD.brotliPercent)}% and ${String(THRESHOLD.brotliBytes)} bytes of Brotli savings on one default fixture.`,
    '',
  ]
  for (const kind of ['script', 'style']) {
    lines.push(`## ${kind === 'script' ? 'JavaScript' : 'CSS'}`, '')
    lines.push(
      '| Fixture | Files | Brotli before | Tool | Brotli saved | % | gzip saved | Valid | References | Meets threshold |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    )
    for (const fixture of deterministic.fixtures) {
      const total = fixture.totals[kind]
      for (const [tool, candidate] of Object.entries(total.candidates)) {
        const saved = candidate.savings
        lines.push(
          `| ${fixture.fixture} | ${String(total.artifacts)} | ${kb(total.before.brotli)} | ${tool} | ` +
            `${saved === undefined ? 'error' : `${String(saved.brotli)} B`} | ` +
            `${saved === undefined ? '–' : String(saved.brotliPercent)} | ` +
            `${saved === undefined ? '–' : `${String(saved.gzip)} B`} | ` +
            `${candidate.allValid ? 'yes' : 'no'} | ${candidate.referencesUnchanged ? 'unchanged' : 'changed'} | ` +
            `${candidate.meetsThreshold ? 'yes' : 'no'} |`,
        )
      }
    }
    lines.push('')
  }
  lines.push('## Source map impact', '')
  for (const impact of deterministic.sourceMapImpact) {
    lines.push(
      `- ${impact.fixture}: ${String(impact.skippedForSourceMap)} of ${String(impact.optimizableArtifacts)} ` +
        'script/style artifacts would be skipped by the optimization pipeline (sibling source map).',
    )
  }
  return `${lines.join('\n')}\n`
}

/** Paths where two values differ, for a readable check failure. */
function differences(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) {
    return []
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return [`${path || '(root)'}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`]
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort(compareText)
  return keys.flatMap((key) => differences(a[key], b[key], path ? `${path}.${key}` : key))
}

const mode = process.argv[2]
if (mode === '--write') {
  const result = await measure(true)
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ ...result.deterministic, timings: result.timings }, null, 2)}\n`,
  )
  writeFileSync(summaryPath, summary(result))
  console.log(`Wrote ${relative(repoRoot, baselinePath)} and ${relative(repoRoot, summaryPath)}`)
} else if (mode === '--check') {
  const committed = JSON.parse(readFileSync(baselinePath, 'utf8'))
  delete committed.timings
  const { deterministic } = await measure(false)
  const found = differences(committed, JSON.parse(JSON.stringify(deterministic)))
  if (found.length > 0) {
    console.error('measurements/baseline.json does not match a fresh measurement:')
    for (const line of found.slice(0, 30)) {
      console.error(`  ${line}`)
    }
    if (found.some((line) => line.startsWith('environment') || line.startsWith('tools'))) {
      console.error('The Node.js, zlib, brotli, or tool versions differ from the baseline.')
    }
    if (found.some((line) => /manifestSha256|before\.sha256/.test(line))) {
      console.error('The fixtures differ from the ones the baseline was measured on.')
    }
    process.exitCode = 1
  } else {
    console.log('measurements/baseline.json matches a fresh measurement (timings not compared).')
  }
} else {
  console.error('Usage: node measure.mjs --write | --check')
  process.exitCode = 1
}
