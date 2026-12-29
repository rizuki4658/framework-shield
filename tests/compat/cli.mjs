// CLI compatibility matrix for @framework-shield/cli (`pnpm test:compat:cli`).
//
// Packs @framework-shield/core and @framework-shield/cli with `pnpm pack`,
// installs the tarballs into a temporary consumer project, and runs the built
// bin with each Node.js binary below against 16 build outputs: the 9 Phase 3
// fingerprint fixtures (copies), 6 outputs of legacy Vite projects built here
// (Vite 2.9, 3.2 and 4.5, each with and without source maps), and the
// `nuxi generate` output of Nuxt 3.14. The CLI audits files on disk: passing
// here says the CLI handles these outputs, not that a bundler version is
// supported in any other way.
//
// Needs registry access or a populated pnpm store, and the Node.js binaries
// below: through nvm (NVM_DIR), or NODE_x_y_z with the path of each binary.
// Node.js 14 has no arm64 build for macOS; its x64 binary runs the CLI, which
// has no native dependencies.

import { createHash } from 'node:crypto'
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  expectations,
  install,
  nodeBinary,
  outsideProject,
  pack,
  printTarballs,
  readJson,
  recorder,
  REPO,
  run,
  withWorkdir,
} from './shared.mjs'

const NODES = ['14.18.0', '16.20.2', '20.19.1', '22.24.0', '24.24.0']
/** Reports of every Node.js version are compared with this one. */
const REFERENCE_NODE = '22.24.0'
/** Legacy Vite projects are built with Node.js 16: their esbuild runs natively on arm64. */
const VITE_BUILD_NODE = '16.20.2'
const NUXT_BUILD_NODE = '20.19.1'
const TIMEOUT = 300_000

const FIXTURES = [
  'nuxt-generate',
  'nuxt-ssr',
  'vite-spa',
  'vite-spa-prod-devtools',
  'vite-spa-sourcemap',
  'vite-spa-sourcemap-hidden',
  'vite-spa-sourcemap-inline',
  'vue-standalone',
  'vue-standalone-dev',
]
const LEGACY_VITE = [
  { vite: '2.9.18', pluginVue: '2.3.4' },
  { vite: '3.2.11', pluginVue: '3.2.0' },
  { vite: '4.5.14', pluginVue: '4.6.2' },
]
const VUE = '3.5.47'
const NUXT = '3.14.1592'

/**
 * Exit code of `audit <output>` with the default configuration, the same on
 * every Node.js version. 0: no finding reaches failOn "critical"; 1: one does.
 * No output has a critical finding: the highest severity is medium (source map
 * references with the "hidden" policy, Vue development builds, production
 * devtools), so every output exits 0.
 */
const EXPECTED_EXIT = {
  'nuxt-generate': 0,
  'nuxt-ssr': 0,
  'vite-spa': 0,
  'vite-spa-prod-devtools': 0,
  'vite-spa-sourcemap': 0,
  'vite-spa-sourcemap-hidden': 0,
  'vite-spa-sourcemap-inline': 0,
  'vue-standalone': 0,
  'vue-standalone-dev': 0,
  'vite-2.9.18': 0,
  'vite-2.9.18-sourcemap': 0,
  'vite-3.2.11': 0,
  'vite-3.2.11-sourcemap': 0,
  'vite-4.5.14': 0,
  'vite-4.5.14-sourcemap': 0,
  'nuxt-3.14.1592': 0,
}

/**
 * Outputs with a medium finding. With failOn "medium" (a JSON configuration
 * file) each of them exits 1 on every Node.js version; the runner also checks
 * that exactly these outputs have a medium finding in the default run.
 */
const MEDIUM_OUTPUTS = [
  'vite-spa-prod-devtools',
  'vite-spa-sourcemap',
  'vite-spa-sourcemap-inline',
  'vue-standalone-dev',
  'vite-2.9.18-sourcemap',
  'vite-3.2.11-sourcemap',
  'vite-4.5.14-sourcemap',
]

/** The SHA-256 of every path, type, link target, and file content below `dir`. */
function hashTree(dir) {
  const hash = createHash('sha256')
  const walk = (relative) => {
    const path = join(dir, relative)
    const stats = lstatSync(path)
    if (stats.isSymbolicLink()) {
      hash.update(`link\0${relative}\0${readlinkSync(path)}\0`)
    } else if (stats.isDirectory()) {
      hash.update(`dir\0${relative}\0`)
      for (const name of readdirSync(path).sort()) walk(relative ? `${relative}/${name}` : name)
    } else {
      hash.update(`file\0${relative}\0`)
      hash.update(readFileSync(path))
      hash.update('\0')
    }
  }
  walk('')
  return hash.digest('hex')
}

/** The report without `timings.analyzers[].durationMs` and `timings.optimizers[].durationMs`. */
function withoutDurations(report) {
  if (report === undefined) return undefined
  const strip = (entries) =>
    entries.map((entry) => {
      const copy = { ...entry }
      delete copy.durationMs
      return copy
    })
  const { timings } = report
  return {
    ...report,
    timings: {
      ...timings,
      analyzers: strip(timings.analyzers),
      optimizers: strip(timings.optimizers),
    },
  }
}

/**
 * Two reports (already without durations) made comparable across Node.js
 * versions. `metrics.runtime` names the Node.js, zlib, and Brotli versions,
 * and compressed sizes depend on the zlib and Brotli versions: raw sizes and
 * artifact counts are always compared, gzip sizes only when both reports have
 * the same zlib version and level, Brotli sizes only when both have the same
 * Brotli version and quality. Everything outside `metrics` is compared as is.
 */
function comparablePair(report, reference) {
  const a = report?.metrics
  const b = reference?.metrics
  if (a === undefined || b === undefined) return [report, reference]
  const sameGzip = a.runtime.zlib === b.runtime.zlib && a.runtime.gzipLevel === b.runtime.gzipLevel
  const sameBrotli =
    a.runtime.brotli === b.runtime.brotli && a.runtime.brotliQuality === b.runtime.brotliQuality
  const total = (t) => ({
    artifacts: t.artifacts,
    raw: t.raw,
    ...(sameGzip ? { gzip: t.gzip } : {}),
    ...(sameBrotli && 'brotli' in t ? { brotli: t.brotli } : {}),
    brotliMeasured: 'brotli' in t,
  })
  const metrics = (m) => ({
    gzipLevel: m.runtime.gzipLevel,
    brotliQuality: m.runtime.brotliQuality,
    categories: Object.fromEntries(Object.entries(m.categories).map(([k, t]) => [k, total(t)])),
    all: total(m.all),
  })
  return [
    { ...report, metrics: metrics(a) },
    { ...reference, metrics: metrics(b) },
  ]
}

/** Whether `report` equals `reference` under the rules of comparablePair. */
function sameReport(report, reference) {
  const [a, b] = comparablePair(report, reference)
  return isDeepStrictEqual(a, b)
}

/** Every leaf path of a JSON value, such as `timings.analyzers.0.durationMs`. */
function leafPaths(value, prefix = '') {
  if (value === null || typeof value !== 'object') return [prefix]
  const entries = Object.entries(value)
  if (entries.length === 0) return [prefix]
  return entries.flatMap(([key, child]) => leafPaths(child, prefix ? `${prefix}.${key}` : key))
}

/** Paths that withoutDurations removed, other than a durationMs of a timing entry. */
function removedBeyondDurations(report) {
  const kept = new Set(leafPaths(withoutDurations(report)))
  return leafPaths(report).filter(
    (path) => !kept.has(path) && !/^timings\.(?:analyzers|optimizers)\.\d+\.durationMs$/.test(path),
  )
}

function version(dir, name) {
  try {
    const path = createRequire(join(dir, 'package.json')).resolve(`${name}/package.json`)
    return JSON.parse(readFileSync(path, 'utf8')).version
  } catch {
    return 'not installed'
  }
}

/** Versions of a package anywhere in the project's pnpm store. */
function storeVersions(dir, name) {
  const prefix = `${name.replace('/', '+')}@`
  return [
    ...new Set(
      readdirSync(join(dir, 'node_modules', '.pnpm'))
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => entry.slice(prefix.length).split('_')[0]),
    ),
  ].join(', ')
}

function writePackage(dir, pkg) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, ...pkg }, null, 2))
}

/** The consumer project with the packed CLI and Core. Returns the bin path. */
function createConsumer(work, packs) {
  const dir = join(work, 'consumer')
  const tarballs = {
    '@framework-shield/core': `file:${packs.core.path}`,
    '@framework-shield/cli': `file:${packs.cli.path}`,
  }
  writePackage(dir, {
    name: 'compat-cli-consumer',
    type: 'module',
    dependencies: tarballs,
    // The CLI tarball depends on core@0.1.0: take it from the tarball too.
    pnpm: { overrides: tarballs },
  })
  install(dir, 'the CLI consumer')
  const cli = realpathSync(join(dir, 'node_modules', '@framework-shield', 'cli'))
  const core = realpathSync(
    createRequire(join(cli, 'package.json')).resolve('@framework-shield/core/package.json'),
  )
  const problems = outsideProject(dir, { cli, core })
  const { bin } = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'))
  return { bin: join(cli, bin['framework-shield']), problems }
}

/** A Vue 3 application built with a legacy Vite: `dist` and `dist-sourcemap`. */
function buildLegacyVite(work, { vite, pluginVue }, node) {
  const dir = join(work, `vite-${vite}`)
  writePackage(dir, {
    name: `compat-cli-vite-${vite}`,
    type: 'module',
    dependencies: { vue: VUE },
    devDependencies: { vite, '@vitejs/plugin-vue': pluginVue },
    pnpm: { onlyBuiltDependencies: ['esbuild'] },
  })
  mkdirSync(join(dir, 'src'))
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n',
  )
  writeFileSync(
    join(dir, 'src', 'main.js'),
    "import { createApp } from 'vue'\nimport App from './App.vue'\ncreateApp(App).mount('#app')\n",
  )
  writeFileSync(
    join(dir, 'src', 'App.vue'),
    '<script setup>\nimport { ref } from "vue"\nconst count = ref(0)\n</script>\n\n' +
      '<template><button @click="count++">{{ count }}</button></template>\n',
  )
  writeFileSync(
    join(dir, 'vite.config.mjs'),
    "import vue from '@vitejs/plugin-vue'\nexport default { plugins: [vue()] }\n",
  )
  install(dir, `Vite ${vite}`)
  const versions = {
    vite: version(dir, 'vite'),
    // @vitejs/plugin-vue 3 and later do not export their package.json.
    '@vitejs/plugin-vue': storeVersions(dir, '@vitejs/plugin-vue'),
    vue: version(dir, 'vue'),
    esbuild: storeVersions(dir, 'esbuild'),
    rollup: storeVersions(dir, 'rollup'),
  }
  const script = join(dir, 'node_modules', 'vite', 'bin', 'vite.js')
  for (const args of [
    ['build', '--outDir', 'dist'],
    ['build', '--outDir', 'dist-sourcemap', '--sourcemap'],
  ]) {
    const result = run(node, script, args, { cwd: dir, timeout: TIMEOUT })
    if (result.status !== 0) {
      throw new Error(`Vite ${vite} ${args.join(' ')} failed:\n${result.out}`)
    }
  }
  return {
    versions,
    outputs: [
      [`vite-${vite}`, join(dir, 'dist')],
      [`vite-${vite}-sourcemap`, join(dir, 'dist-sourcemap')],
    ],
  }
}

/** A Nuxt 3.14 application generated as static files: `.output/public`. */
function buildNuxt(work, node) {
  const dir = join(work, `nuxt-${NUXT}`)
  writePackage(dir, {
    name: `compat-cli-nuxt-${NUXT}`,
    type: 'module',
    dependencies: { nuxt: NUXT, vue: VUE },
    pnpm: {
      // Prerendering fails with unstorage 1.17.6 ("Invalid key"), also without
      // Framework Shield, as with Nuxt 3.15.4 (tests/compat/nuxt.mjs).
      overrides: { unstorage: '1.17.5' },
      onlyBuiltDependencies: ['esbuild', '@parcel/watcher'],
    },
  })
  mkdirSync(join(dir, 'pages'))
  writeFileSync(
    join(dir, 'nuxt.config.ts'),
    "export default defineNuxtConfig({ compatibilityDate: '2026-12-01', devtools: { enabled: false }, telemetry: false })\n",
  )
  writeFileSync(join(dir, 'app.vue'), '<template><NuxtPage /></template>\n')
  writeFileSync(join(dir, 'pages', 'index.vue'), '<template><p>home</p></template>\n')
  writeFileSync(join(dir, 'pages', 'about.vue'), '<template><p>about</p></template>\n')
  install(dir, `Nuxt ${NUXT}`)
  const versions = {
    nuxt: version(dir, 'nuxt'),
    vue: version(dir, 'vue'),
    nitropack: storeVersions(dir, 'nitropack'),
    vite: storeVersions(dir, 'vite'),
    unstorage: storeVersions(dir, 'unstorage'),
  }
  const nuxtPkg = createRequire(join(dir, 'package.json')).resolve('nuxt/package.json')
  const { bin } = JSON.parse(readFileSync(nuxtPkg, 'utf8'))
  const script = join(dirname(nuxtPkg), typeof bin === 'string' ? bin : (bin.nuxi ?? bin.nuxt))
  // Child processes of Nuxt use the same Node.js.
  const env = { PATH: `${dirname(node)}:${process.env.PATH ?? ''}` }
  const result = run(node, script, ['generate'], { cwd: dir, env, timeout: TIMEOUT })
  if (result.status !== 0) {
    throw new Error(`nuxi generate (Nuxt ${NUXT}) failed:\n${result.out}`)
  }
  return { versions, outputs: [[`nuxt-${NUXT}`, join(dir, '.output', 'public')]] }
}

/** Copies the fixtures, so a broken CLI cannot change the committed files. */
function copyFixtures(work) {
  return FIXTURES.map((name) => {
    const source = join(REPO, 'tests', 'fingerprint', 'fixtures', name, 'output')
    const target = join(work, 'fixtures', name)
    cpSync(source, target, { recursive: true })
    return [name, target]
  })
}

async function main() {
  const nodes = NODES.map((version) => [version, nodeBinary(version)])
  const node = Object.fromEntries(nodes)
  const results = recorder()
  const fixtureHashes = Object.fromEntries(
    FIXTURES.map((name) => [
      name,
      hashTree(join(REPO, 'tests', 'fingerprint', 'fixtures', name, 'output')),
    ]),
  )

  await withWorkdir(async (work) => {
    const packs = pack(work, 'cli')
    printTarballs(packs)
    const consumer = createConsumer(work, packs)
    console.log('Consumer project')
    results.record('CLI and Core resolve inside the consumer project', consumer.problems)

    const outputs = copyFixtures(work)
    console.log(`\nBuilding legacy projects (Vite with Node.js ${VITE_BUILD_NODE})`)
    for (const legacy of LEGACY_VITE) {
      const built = buildLegacyVite(work, legacy, node[VITE_BUILD_NODE])
      console.log(`  Vite ${legacy.vite}: ${JSON.stringify(built.versions)}`)
      outputs.push(...built.outputs)
    }
    console.log(`Building Nuxt ${NUXT} (nuxi generate with Node.js ${NUXT_BUILD_NODE})`)
    const nuxt = buildNuxt(work, node[NUXT_BUILD_NODE])
    console.log(`  Nuxt ${NUXT}: ${JSON.stringify(nuxt.versions)}`)
    outputs.push(...nuxt.outputs)
    if (outputs.length !== 16) {
      throw new Error(`expected 16 outputs, found ${String(outputs.length)}`)
    }

    const cwd = join(work, 'cwd')
    const configCwd = join(work, 'cwd-config')
    const reports = join(work, 'reports')
    mkdirSync(cwd)
    mkdirSync(reports)
    mkdirSync(configCwd)
    // Imported by each Node.js binary; the report path comes from the runner.
    writeFileSync(
      join(configCwd, 'framework-shield.config.mjs'),
      "export default { failOn: 'never', report: { json: process.env.FS_REPORT } }\n",
    )
    writeFileSync(join(cwd, 'bad.json'), '{ "failOn": "bogus" }\n')
    const mediumCwd = join(work, 'cwd-medium')
    mkdirSync(mediumCwd)
    writeFileSync(join(mediumCwd, 'framework-shield.config.json'), '{ "failOn": "medium" }\n')
    const cli = (version, args, options) =>
      run(node[version], consumer.bin, args, { timeout: TIMEOUT, ...options })

    const exits = {}
    const normalized = {}
    const mediumExits = {}
    const mediumNormalized = {}
    for (const [nodeVersion] of nodes) {
      console.log(`\nNode.js ${nodeVersion}`)
      {
        const e = expectations()
        const versionRun = cli(nodeVersion, ['--version'], { cwd })
        e.status(versionRun, 0)
        e.ok(versionRun.out.trim() === '0.1.0', `--version printed ${versionRun.out.trim()}`)
        const help = cli(nodeVersion, ['--help'], { cwd })
        e.status(help, 0)
        e.has(help, 'Usage: framework-shield <command> [options]')
        results.record('--version and --help', e.failed)
      }
      {
        const e = expectations()
        const [, output] = outputs[0]
        const inside = cli(
          nodeVersion,
          ['audit', output, '--report-json', join(output, 'r.json')],
          {
            cwd,
          },
        )
        e.status(inside, 2)
        e.has(inside, 'The JSON report path is inside the audited directory.')
        e.lacks(inside, work)
        const bad = cli(nodeVersion, ['audit', output, '--config', 'bad.json'], { cwd })
        e.status(bad, 2)
        e.has(bad, 'bad.json: Invalid configuration:')
        e.lacks(bad, work)
        results.record('usage and configuration errors exit 2 without paths', e.failed)
      }

      for (const [name, output] of outputs) {
        const e = expectations()
        const before = hashTree(output)
        const defaultReport = join(reports, `${name}-${nodeVersion}-default.json`)
        const audit = cli(nodeVersion, ['audit', output, '--report-json', defaultReport], { cwd })
        exits[name] = { ...exits[name], [nodeVersion]: audit.status }
        if (EXPECTED_EXIT[name] === undefined) {
          e.ok(false, `no expected exit code (actual ${String(audit.status)})`)
        } else {
          e.status(audit, EXPECTED_EXIT[name])
        }
        e.has(audit, 'Framework Shield\n')
        const report = readJson(reports, `${name}-${nodeVersion}-default.json`)
        e.ok(report !== undefined, 'the default JSON report was not written')
        if (report !== undefined) {
          const removed = removedBeyondDurations(report)
          e.ok(removed.length === 0, `normalization removed ${removed.join(', ')}`)
        }
        normalized[name] = { ...normalized[name], [nodeVersion]: withoutDurations(report) }

        const configReport = join(reports, `${name}-${nodeVersion}-config.json`)
        const configured = cli(nodeVersion, ['audit', output], {
          cwd: configCwd,
          env: { FS_REPORT: configReport },
        })
        e.status(configured, 0)
        e.has(configured, 'fail on: never')
        const fromConfig = readJson(reports, `${name}-${nodeVersion}-config.json`)
        e.ok(fromConfig !== undefined, 'the .mjs configuration did not write its JSON report')
        e.ok(
          isDeepStrictEqual(fromConfig?.audit?.findings, report?.audit?.findings),
          'findings with the .mjs configuration differ from the default run',
        )
        e.ok(hashTree(output) === before, 'the output changed during the audit')
        results.record(`${name}: default and .mjs configuration`, e.failed)

        // The detailed terminal report: the same summary first, one block per
        // finding, no color through a pipe, and no local path.
        const t = expectations()
        const detailed = cli(nodeVersion, ['audit', output, '--report-terminal', 'detailed'], {
          cwd,
        })
        t.status(detailed, audit.status)
        const [summary] = detailed.out.split('\n\n')
        t.ok(audit.out.startsWith(`${summary}\n`), 'the detailed report changes the summary')
        const blocks = detailed.out.match(/^ {2}[a-z]+\/[a-z0-9-]+(?: {2}.*)?$/gm) ?? []
        t.ok(
          blocks.length === (report?.audit?.findings.length ?? -1),
          `${String(blocks.length)} finding blocks for ${String(report?.audit?.findings.length)} findings`,
        )
        t.has(detailed, '\nBundle without source maps (gzip level 9, Brotli not measured)\n')
        t.lacks(detailed, '\u001B')
        t.lacks(detailed, work)
        results.record(`${name}: --report-terminal detailed`, t.failed)

        // The HTML report: a self-contained document without scripts or local paths.
        const h = expectations()
        const htmlReport = join(reports, `${name}-${nodeVersion}.html`)
        const withHtml = cli(nodeVersion, ['audit', output, '--report-html', htmlReport], { cwd })
        h.status(withHtml, audit.status)
        h.has(withHtml, 'HTML report written to ')
        let html = ''
        try {
          html = readFileSync(htmlReport, 'utf8')
        } catch {
          h.ok(false, 'the HTML report was not written')
        }
        h.ok(html.startsWith('<!doctype html>\n'), 'the HTML report has no doctype')
        h.ok(!/<script/i.test(html), 'the HTML report contains a script')
        h.ok(!html.includes(work), 'the HTML report contains a local path')
        h.ok(
          html.split('<article class="finding').length - 1 ===
            (report?.audit?.findings.length ?? -1),
          'the HTML report does not have one article per finding',
        )
        results.record(`${name}: --report-html`, h.failed)
      }

      for (const [name, output] of outputs.filter(([n]) => MEDIUM_OUTPUTS.includes(n))) {
        const e = expectations()
        const before = hashTree(output)
        const mediumReport = join(reports, `${name}-${nodeVersion}-medium.json`)
        const audit = cli(nodeVersion, ['audit', output, '--report-json', mediumReport], {
          cwd: mediumCwd,
        })
        mediumExits[name] = { ...mediumExits[name], [nodeVersion]: audit.status }
        e.status(audit, 1)
        e.has(audit, 'fail on: medium')
        e.has(audit, 'Result: fail')
        const report = readJson(reports, `${name}-${nodeVersion}-medium.json`)
        e.ok(report !== undefined, 'the JSON report was not written')
        e.ok(report?.outcome?.failBuild === true, 'report.outcome.failBuild is not true')
        e.ok(
          isDeepStrictEqual(
            report?.audit?.findings,
            normalized[name][nodeVersion]?.audit?.findings,
          ),
          'findings with failOn "medium" differ from the default run',
        )
        mediumNormalized[name] = {
          ...mediumNormalized[name],
          [nodeVersion]: withoutDurations(report),
        }
        e.ok(hashTree(output) === before, 'the output changed during the audit')
        results.record(`${name}: failOn "medium" exits 1`, e.failed)
      }
    }

    console.log(
      `\nReports compared with Node.js ${REFERENCE_NODE} (without durationMs; compressed sizes only between equal zlib or Brotli versions)`,
    )
    {
      const [first] = outputs
      const reference = normalized[first[0]][REFERENCE_NODE]?.metrics?.runtime
      for (const v of NODES) {
        const runtime = normalized[first[0]][v]?.metrics?.runtime
        console.log(
          `  Node.js ${v}: zlib ${runtime?.zlib ?? '?'} (gzip ${runtime?.zlib === reference?.zlib ? 'compared' : 'not compared'}), Brotli ${runtime?.brotli ?? '?'}`,
        )
      }
    }
    for (const [name] of outputs) {
      const reference = normalized[name][REFERENCE_NODE]
      const differing = NODES.filter((v) => !sameReport(normalized[name][v], reference))
      const sameExit = new Set(Object.values(exits[name])).size === 1
      results.record(`${name}: identical reports and exit codes on every Node.js version`, [
        ...differing.map((v) => `the report on Node.js ${v} differs`),
        ...(sameExit ? [] : [`exit codes differ: ${JSON.stringify(exits[name])}`]),
      ])
    }
    for (const name of MEDIUM_OUTPUTS) {
      const reference = mediumNormalized[name]?.[REFERENCE_NODE]
      const differing = NODES.filter((v) => !sameReport(mediumNormalized[name]?.[v], reference))
      results.record(`${name}: identical failOn "medium" reports on every Node.js version`, [
        ...differing.map((v) => `the report on Node.js ${v} differs`),
      ])
    }
    {
      const withMedium = outputs
        .filter(([name]) =>
          (normalized[name][REFERENCE_NODE]?.audit.findings ?? []).some(
            ({ severity }) => severity === 'medium',
          ),
        )
        .map(([name]) => name)
      results.record(
        'the outputs with a medium finding are exactly MEDIUM_OUTPUTS',
        isDeepStrictEqual([...withMedium].sort(), [...MEDIUM_OUTPUTS].sort())
          ? []
          : [`outputs with a medium finding: ${withMedium.join(', ')}`],
      )
    }

    console.log('\nExit codes and findings per severity (default configuration)')
    for (const [name] of outputs) {
      const severities = {}
      for (const { severity } of normalized[name][REFERENCE_NODE]?.audit.findings ?? []) {
        severities[severity] = (severities[severity] ?? 0) + 1
      }
      console.log(
        `  ${name}: exit ${JSON.stringify(exits[name])} findings ${JSON.stringify(severities)}`,
      )
    }
    console.log('\nExit codes with failOn "medium"')
    for (const name of MEDIUM_OUTPUTS) {
      console.log(`  ${name}: exit ${JSON.stringify(mediumExits[name])}`)
    }
  })

  console.log('\nCommitted fixtures')
  results.record(
    'unchanged after the run',
    FIXTURES.filter(
      (name) =>
        hashTree(join(REPO, 'tests', 'fingerprint', 'fixtures', name, 'output')) !==
        fixtureHashes[name],
    ).map((name) => `${name} changed`),
  )
  results.summary()
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
