// Audit benchmark (Phase 8 STEP 5): time and peak memory of Core's audit on the
// fingerprint fixtures and on synthetic outputs (1,000 files, 10,000 files, and
// one 50 MB file). Informational only: nothing here passes or fails.
//
//   pnpm benchmark                      build, then print a Markdown table
//   pnpm benchmark -- --json <path>     also write the results as JSON
//
// Each run audits in a new process (tests/benchmark/audit-once.mjs), so the
// peak resident set size is that of one audit. Times and memory depend on the
// machine; the environment is printed with the results.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, loadavg, release, tmpdir, totalmem, type } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const FIXTURES = join(REPO, 'tests', 'fingerprint', 'fixtures')
const AUDIT_ONCE = fileURLToPath(new URL('audit-once.mjs', import.meta.url))
const RUNS = 5

const FIXTURE_NAMES = [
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

/** Deterministic pseudo-random text (a linear congruential generator), so every run audits the same bytes. */
function generator(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

/** A JavaScript module of about `size` bytes that looks like minified output. */
function script(next, size) {
  const parts = []
  let length = 0
  while (length < size) {
    const n = next()
    const part = `const a${(n % 46656).toString(36)}=${n % 997},b${(n >>> 7) % 1000}="${n.toString(36)}";export{a${(n % 46656).toString(36)} as x${n % 500}};`
    parts.push(part)
    length += part.length
  }
  return `${parts.join('')}\n`
}

const HTML =
  '<!doctype html><html><head><script type="module" src="/assets/0.js"></script></head><body><div id="app"></div></body></html>\n'

/** Synthetic build outputs, written below `root`. */
const SYNTHETIC = [
  {
    name: 'synthetic-empty',
    note: 'index.html only: the memory of Node.js and Core',
    write(dir) {
      writeFileSync(join(dir, 'index.html'), HTML)
    },
  },
  {
    name: 'synthetic-1k-files',
    note: '1,000 scripts of about 10 KB',
    write(dir) {
      const next = generator(1)
      writeFileSync(join(dir, 'index.html'), HTML)
      for (let i = 0; i < 1000; i += 1) {
        const folder = join(dir, 'assets', String(i % 10))
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, `${i}.js`), script(next, 10_000))
      }
    },
  },
  {
    name: 'synthetic-10k-files',
    note: '10,000 files of about 1 KB (9,000 scripts, 1,000 styles)',
    write(dir) {
      const next = generator(2)
      writeFileSync(join(dir, 'index.html'), HTML)
      for (let i = 0; i < 10_000; i += 1) {
        const folder = join(dir, 'assets', String(i % 100))
        mkdirSync(folder, { recursive: true })
        if (i % 10 === 9) {
          writeFileSync(
            join(folder, `${i}.css`),
            `.c${i}{color:#${(next() % 4096).toString(16)}}\n`.repeat(40),
          )
        } else {
          writeFileSync(join(folder, `${i}.js`), script(next, 1_000))
        }
      }
    },
  },
  {
    name: 'synthetic-50mb-file',
    note: 'one script of 50 MB',
    write(dir) {
      const next = generator(3)
      writeFileSync(join(dir, 'index.html'), HTML)
      mkdirSync(join(dir, 'assets'))
      writeFileSync(join(dir, 'assets', '0.js'), script(next, 50 * 1024 * 1024))
    },
  },
]

function auditOnce(directory) {
  const result = spawnSync(process.execPath, [AUDIT_ONCE, directory], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`the audit of ${directory} failed:\n${result.stderr}`)
  }
  return JSON.parse(result.stdout)
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function measure(name, note, directory) {
  const runs = Array.from({ length: RUNS }, () => auditOnce(directory))
  const [first] = runs
  return {
    name,
    note,
    files: first.files,
    bytes: first.bytes,
    status: first.status,
    findings: first.findings,
    medianMs: {
      scan: median(runs.map((r) => r.scanMs)),
      audit: median(runs.map((r) => r.auditMs)),
      report: median(runs.map((r) => r.reportMs)),
      total: median(runs.map((r) => r.totalMs)),
    },
    totalMsRange: [
      Math.min(...runs.map((r) => r.totalMs)),
      Math.max(...runs.map((r) => r.totalMs)),
    ],
    medianMaxRssMiB: median(runs.map((r) => r.maxRssKiB)) / 1024,
  }
}

const size = (bytes) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MiB`
    : `${(bytes / 1024).toFixed(1)} KiB`
const ms = (value) => (value >= 100 ? value.toFixed(0) : value.toFixed(1))

function main() {
  const jsonIndex = process.argv.indexOf('--json')
  const jsonPath = jsonIndex === -1 ? undefined : process.argv[jsonIndex + 1]
  const environment = {
    node: process.version,
    os: `${type()} ${release()} ${arch()}`,
    cpu: `${cpus()[0]?.model ?? 'unknown'} (${String(cpus().length)} logical cores)`,
    memory: size(totalmem()),
    runsPerCase: RUNS,
    // 1-minute load average before and after: another busy process on the
    // machine makes times longer and more spread out.
    loadBefore: loadavg()[0] ?? 0,
  }

  const results = FIXTURE_NAMES.map((name) =>
    measure(name, 'fingerprint fixture', join(FIXTURES, name, 'output')),
  )
  const root = mkdtempSync(join(tmpdir(), 'fs-benchmark-'))
  try {
    for (const { name, note, write } of SYNTHETIC) {
      const dir = join(root, name)
      mkdirSync(dir)
      write(dir)
      results.push(measure(name, note, dir))
      rmSync(dir, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  environment.loadAfter = loadavg()[0] ?? 0
  const cores = cpus().length
  console.log(
    `Load average (1 min): ${environment.loadBefore.toFixed(1)} before, ${environment.loadAfter.toFixed(1)} after, on ${String(cores)} logical cores.`,
  )
  if (Math.max(environment.loadBefore, environment.loadAfter) > cores / 2) {
    console.log('Warning: the machine was busy; the times are not representative.')
  }
  console.log(
    `Node.js ${environment.node}, ${environment.os}, ${environment.cpu}, ${environment.memory} memory; median of ${String(RUNS)} runs per case.\n`,
  )
  console.log(
    '| Case | Files | Size | Scan ms | Audit ms | Report ms | Total ms (min–max) | Peak RSS |',
  )
  console.log(
    '| ---- | ----: | ---: | ------: | -------: | --------: | -----------------: | -------: |',
  )
  for (const r of results) {
    console.log(
      `| \`${r.name}\` | ${String(r.files)} | ${size(r.bytes)} | ${ms(r.medianMs.scan)} | ${ms(r.medianMs.audit)} | ${ms(r.medianMs.report)} | ${ms(r.medianMs.total)} (${ms(r.totalMsRange[0])}–${ms(r.totalMsRange[1])}) | ${r.medianMaxRssMiB.toFixed(0)} MiB |`,
    )
  }
  if (jsonPath !== undefined) {
    writeFileSync(jsonPath, `${JSON.stringify({ environment, results }, null, 2)}\n`)
    console.log(`\nResults written to ${jsonPath}`)
  }
}

main()
