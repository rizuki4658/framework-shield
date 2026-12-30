// Golden reports: the JSON report, the text summary, the detailed terminal
// report, and the HTML report of every fingerprint fixture under a few
// configurations, compared with the committed files in
// golden/reports/. Any change to an analyzer, the catalog, the report, or the
// summary shows up as a diff here.
//
// The files are only written by `pnpm golden:update`, and every change must be
// reviewed (`git diff tests/golden/reports`) before it is committed. A normal
// test run never writes them.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatHtmlReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  measureBundleMetrics,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { Report } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
import { htmlProblems } from '../unit/helpers/html.js'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const FIXTURES_DIR = join(REPO, 'tests', 'fingerprint', 'fixtures')
const GOLDEN_DIR = fileURLToPath(new URL('reports/', import.meta.url))
const UPDATE = process.env['npm_lifecycle_event'] === 'golden:update'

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

const CONFIGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  default: {},
  'source-maps-forbid': { sourceMaps: 'forbid' },
  'fail-on-medium': { failOn: 'medium' },
  // Raw sizes, so that the compliance does not depend on the zlib version: a
  // limit every fixture exceeds, limits none exceeds, and per-artifact limits.
  budgets: {
    budgets: {
      compression: 'none',
      script: { total: 1000, each: 100000 },
      style: { total: 1000000 },
      html: { each: 100 },
      all: { total: 10000000 },
    },
  },
}

/**
 * The report without `timings.analyzers[].durationMs` and
 * `timings.optimizers[].durationMs`, the only values that differ between
 * identical runs. Everything else, including the rest of `timings`, is kept.
 */
function normalize(json: string): string {
  const report = JSON.parse(json) as {
    timings: { analyzers: Record<string, unknown>[]; optimizers: Record<string, unknown>[] }
  }
  for (const entry of [...report.timings.analyzers, ...report.timings.optimizers]) {
    delete entry['durationMs']
  }
  return `${JSON.stringify(report, null, 2)}\n`
}

async function audit(fixture: string, config: Readonly<Record<string, unknown>>) {
  const build = await createBuildContext({ rootDir: join(FIXTURES_DIR, fixture, 'output') })
  const result = await runAudit({
    registry: createDefaultAnalyzerRegistry(),
    build,
    config: resolveConfig(config),
  })
  const metrics = await measureBundleMetrics(build)
  const report = createReport({ build, audit: result, metrics, config: resolveConfig(config) })
  return { report, json: normalize(formatJsonReport(report)), text: formatTextSummary(report) }
}

/**
 * The report with the compressed sizes and runtime versions of the golden JSON.
 * The terminal and HTML reports show compressed sizes, which depend on the zlib
 * and Brotli versions; with the golden values, their files compare on any
 * runtime. The sizes themselves are compared by the compressed sizes test.
 */
function withGoldenSizes(report: Report, goldenJson?: string): Report {
  if (goldenJson === undefined) {
    return report
  }
  const copy = JSON.parse(formatJsonReport(report)) as Report & { metrics?: MetricsJson }
  const golden = (JSON.parse(goldenJson) as { metrics?: MetricsJson }).metrics
  if (copy.metrics !== undefined && golden !== undefined) {
    for (const [name, totals] of Object.entries(golden.categories)) {
      Object.assign(copy.metrics.categories[name] ?? {}, totals)
    }
    Object.assign(copy.metrics.all, golden.all)
    Object.assign(copy.metrics.runtime, golden.runtime)
  }
  return copy
}

function terminal(report: Report, goldenJson?: string): string {
  return formatTerminalReport(withGoldenSizes(report, goldenJson))
}

function html(report: Report, goldenJson?: string): string {
  return formatHtmlReport(withGoldenSizes(report, goldenJson))
}

interface Totals {
  gzip?: number
  brotli?: number
}
interface MetricsJson {
  runtime: { node?: string; zlib?: string; brotli?: string }
  categories: Record<string, Totals>
  all: Totals
}

/**
 * A report without what depends on the runtime: the Node.js, zlib, and Brotli
 * versions, and the compressed sizes, which differ between zlib and Brotli
 * versions. Raw sizes, artifact counts, and compression settings are kept.
 * The compressed sizes are compared separately, on the runtime of the golden
 * files only.
 */
function withoutRuntime(json: string): string {
  const report = JSON.parse(json) as { metrics?: MetricsJson }
  const { metrics } = report
  if (metrics !== undefined) {
    metrics.runtime.node = '<runtime>'
    metrics.runtime.zlib = '<runtime>'
    if (metrics.runtime.brotli !== undefined) metrics.runtime.brotli = '<runtime>'
    for (const totals of [...Object.values(metrics.categories), metrics.all]) {
      delete totals.gzip
      delete totals.brotli
    }
  }
  return `${JSON.stringify(report, null, 2)}\n`
}

/** The compressed sizes of a report: `{ "script.gzip": 123, …, "all.gzip": 456 }`. */
function compressedSizes(json: string): Record<string, number> {
  const { metrics } = JSON.parse(json) as { metrics: MetricsJson }
  const sizes: Record<string, number> = {}
  for (const [name, totals] of [
    ...Object.entries(metrics.categories),
    ['all', metrics.all] as const,
  ]) {
    if (totals.gzip !== undefined) sizes[`${name}.gzip`] = totals.gzip
    if (totals.brotli !== undefined) sizes[`${name}.brotli`] = totals.brotli
  }
  return sizes
}

/** The zlib version and gzip level the golden files were written with. */
function goldenZlib(): string {
  const { metrics } = JSON.parse(
    readFileSync(join(GOLDEN_DIR, 'vite-spa', 'default.json'), 'utf8'),
  ) as { metrics: { runtime: { zlib: string; gzipLevel: number } } }
  return `${metrics.runtime.zlib} level ${String(metrics.runtime.gzipLevel)}`
}

const CASES = FIXTURES.flatMap((fixture) =>
  Object.keys(CONFIGS).map((config) => ({ fixture, config })),
)

/** Golden file names, relative to golden/reports/. */
const EXPECTED_FILES = CASES.flatMap(({ fixture, config }) => [
  `${fixture}/${config}.json`,
  `${fixture}/${config}.txt`,
  `${fixture}/${config}.terminal.txt`,
  `${fixture}/${config}.html`,
]).sort()

function goldenFiles(): string[] {
  if (!existsSync(GOLDEN_DIR)) return []
  return readdirSync(GOLDEN_DIR, { recursive: true, encoding: 'utf8' })
    .map((path) => path.split('\\').join('/'))
    .filter((path) => /\.(?:json|txt|html)$/.test(path))
    .sort()
}

/** Every source map of a fixture: `.map` files and inline `data:` URLs. */
function sourceMaps(fixture: string): { sourcesContent?: unknown }[] {
  const dir = join(FIXTURES_DIR, fixture, 'output')
  const maps: { sourcesContent?: unknown }[] = []
  for (const path of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (path.endsWith('.map')) {
      maps.push(JSON.parse(readFileSync(join(dir, path), 'utf8')) as { sourcesContent?: unknown })
    } else if (path.endsWith('.js')) {
      const inline =
        /sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)/.exec(
          readFileSync(join(dir, path), 'utf8'),
        )
      if (inline?.[1] !== undefined) {
        maps.push(
          JSON.parse(Buffer.from(inline[1], 'base64').toString('utf8')) as {
            sourcesContent?: unknown
          },
        )
      }
    }
  }
  return maps
}

/** Lines of embedded original sources, long enough not to match by chance. */
function sourceLines(fixture: string): string[] {
  return sourceMaps(fixture).flatMap(({ sourcesContent }) =>
    (Array.isArray(sourcesContent) ? sourcesContent : [])
      .filter((content): content is string => typeof content === 'string')
      .flatMap((content) => content.split('\n').map((line) => line.trim()))
      .filter((line) => line.length >= 30),
  )
}

/** Every key of a JSON value. */
function keys(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => [key, ...keys(child)])
}

/**
 * As root (uid 0) the user name is "root", a word that fixture contents contain
 * ("nuxt-root-element", "rootContainer"): it is not checked then. The home
 * directory ("/root") and the repository path still are.
 */
const IS_ROOT = process.getuid?.() === 0

/** Values that must never appear in a committed report. */
const PRIVATE = [
  REPO,
  REPO.replace(/[\\/]$/, ''),
  homedir(),
  ...(IS_ROOT ? [] : [userInfo().username]),
].filter((value) => value.length > 2)

describe.runIf(UPDATE)('golden reports: update', () => {
  it('writes every golden file and removes stale ones', async () => {
    for (const path of goldenFiles()) {
      if (!EXPECTED_FILES.includes(path)) rmSync(join(GOLDEN_DIR, path))
    }
    for (const { fixture, config } of CASES) {
      const { report, json, text } = await audit(fixture, CONFIGS[config] ?? {})
      mkdirSync(join(GOLDEN_DIR, fixture), { recursive: true })
      writeFileSync(join(GOLDEN_DIR, fixture, `${config}.json`), json)
      writeFileSync(join(GOLDEN_DIR, fixture, `${config}.txt`), text)
      writeFileSync(join(GOLDEN_DIR, fixture, `${config}.terminal.txt`), terminal(report))
      writeFileSync(join(GOLDEN_DIR, fixture, `${config}.html`), html(report))
    }
    expect(goldenFiles()).toEqual(EXPECTED_FILES)
    console.log('Golden reports written. Review them with: git diff tests/golden/reports')
  })
})

describe.skipIf(UPDATE)('golden reports', () => {
  it('has exactly one JSON, summary, terminal, and HTML report per fixture and configuration', () => {
    expect(goldenFiles()).toEqual(EXPECTED_FILES)
  })

  it.each(CASES)('$fixture with $config matches the golden files', async ({ fixture, config }) => {
    const { report, json, text } = await audit(fixture, CONFIGS[config] ?? {})
    const golden = readFileSync(join(GOLDEN_DIR, fixture, `${config}.json`), 'utf8')
    const hint = `Run \`pnpm golden:update\` and review the diff if the change is intended.`

    expect(withoutRuntime(json), hint).toBe(withoutRuntime(golden))
    expect(text, hint).toBe(readFileSync(join(GOLDEN_DIR, fixture, `${config}.txt`), 'utf8'))
    expect(terminal(report, golden), hint).toBe(
      readFileSync(join(GOLDEN_DIR, fixture, `${config}.terminal.txt`), 'utf8'),
    )
    expect(html(report, golden), hint).toBe(
      readFileSync(join(GOLDEN_DIR, fixture, `${config}.html`), 'utf8'),
    )
  })

  // Compressed sizes depend on the zlib version: they are compared only on the
  // runtime that wrote the golden files, and skipped elsewhere.
  const runtime = `${process.versions.zlib} level 9`
  describe.skipIf(UPDATE || !existsSync(GOLDEN_DIR) || goldenZlib() !== runtime)(
    `compressed sizes (zlib ${runtime}, the same as the golden files)`,
    () => {
      it.each(CASES)('$fixture with $config', async ({ fixture, config }) => {
        const { json } = await audit(fixture, CONFIGS[config] ?? {})
        const golden = readFileSync(join(GOLDEN_DIR, fixture, `${config}.json`), 'utf8')

        expect(compressedSizes(json)).toEqual(compressedSizes(golden))
      })
    },
  )

  it('the fixtures embed original sources, so the next test checks something', () => {
    expect(sourceLines('vite-spa-sourcemap').length).toBeGreaterThan(0)
    expect(sourceLines('vite-spa-sourcemap-inline').length).toBeGreaterThan(0)
  })

  it.each(EXPECTED_FILES)('%s contains no local path, user name, or source contents', (path) => {
    const text = readFileSync(join(GOLDEN_DIR, path), 'utf8')
    const fixture = path.split('/')[0] ?? ''

    for (const value of PRIVATE) {
      expect(text).not.toContain(value)
    }
    for (const line of sourceLines(fixture)) {
      expect(text).not.toContain(line)
    }
    if (path.endsWith('.json')) {
      expect(keys(JSON.parse(text))).not.toContain('sourcesContent')
    }
    if (path.endsWith('.html')) {
      expect(htmlProblems(text)).toEqual([])
    }
  })
})
