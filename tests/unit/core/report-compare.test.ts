// Phase 9 STEP 5: comparing two reports.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareReports, readReport } from '@framework-shield/core'
import type { ComparableReport, Report, ReportComparison } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
// Internal: the path normalization is not a public export.
import { normalizeHashedPath } from '../../../packages/core/src/report/compare.js'

const GOLDEN = fileURLToPath(new URL('../../golden/reports/', import.meta.url))
const V1 = fileURLToPath(new URL('fixtures/report-v1/', import.meta.url))

/** A report as plain, editable JSON. */
type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T
type Json = Mutable<Report>
type Exposure = NonNullable<Json['exposure']>

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing in the golden report')
  return value
}

/** A golden report as an adapter writes it, with the durations the golden files leave out. */
function golden(path: string): Json {
  const report = JSON.parse(readFileSync(join(GOLDEN, path), 'utf8')) as Json
  for (const entry of [...report.timings.analyzers, ...report.timings.optimizers]) {
    ;(entry as { durationMs?: number }).durationMs ??= 1
  }
  return report
}

function unchanged(): void {
  // The golden report as it is.
}

/** A golden report through readReport, as a consumer gets it. */
function read(path: string, change: (report: Json) => void = unchanged): ComparableReport {
  const report = golden(path)
  change(report)
  return readReport(JSON.stringify(report)).report
}

const v1 = (path: string) => readReport(readFileSync(join(V1, path), 'utf8')).report

function findingsOf(result: ReportComparison) {
  if (result.findings.status !== 'compared') throw new Error('findings')
  return result.findings
}

function metricsOf(result: ReportComparison) {
  if (result.metrics.status !== 'compared') throw new Error('metrics')
  return result.metrics
}

function limitsOf(result: ReportComparison) {
  if (result.budgets.status !== 'compared') throw new Error('budgets')
  return result.budgets.limits
}

describe('normalizeHashedPath', () => {
  it.each([
    ['assets/index-D1eu51MO.js', 'assets/index-[hash].js'],
    ['assets/index-D1eu51MO.js.map', 'assets/index-[hash].js.map'],
    ['assets/index-DvN__x5e.css', 'assets/index-[hash].css'],
    ['_nuxt/error-404.BeMFOAzT.css', '_nuxt/error-404.[hash].css'],
    ['_nuxt/BZLugN0C.js', '_nuxt/[hash].js'],
    ['_nuxt/jSAzcsgg.js', '_nuxt/[hash].js'],
    ['app/_nuxt/BoL-GTdy.js', 'app/_nuxt/[hash].js'],
  ])('%s is %s', (path, normalized) => {
    expect(normalizeHashedPath(path)).toBe(normalized)
  })

  it.each([
    ['a word of 8 lowercase letters', 'assets/index-polyfill.js'],
    ['a whole name outside _nuxt', 'assets/BZLugN0C.js'],
    ['7 characters', 'assets/index-D1eu51M.js'],
    ['9 characters', 'assets/index-D1eu51MOx.js'],
    ['no separator', 'assets/indexD1eu51MO.js'],
    ['dotted names', 'vue.global.prod.js'],
    ['a short name in _nuxt', '_nuxt/entry.js'],
    ['a name without an extension', 'assets/index-D1eu51MO'],
  ])('keeps %s: %s', (_case, path) => {
    expect(normalizeHashedPath(path)).toBe(path)
  })
})

describe('compareReports: a report with itself', () => {
  it.each(['nuxt-generate/budgets.json', 'vite-spa-sourcemap/default.json'])(
    'finds no change in %s',
    (path) => {
      const report = read(path)
      const result = compareReports(report, report)

      expect(result.outcome.change).toBe('unchanged')
      expect(findingsOf(result)).toMatchObject({ added: [], removed: [], changed: [] })
      const raw = metricsOf(result).raw
      expect(
        [raw.script, raw.style, raw.html, raw.asset, raw.other, raw.all].every(
          (total) => total.delta === 0,
        ),
      ).toBe(true)
      expect(result.exposure).toMatchObject({ change: 'unchanged', signals: [] })
      expect(result.notes).toEqual(path.includes('budgets') ? [] : ['budgets-unavailable'])
    },
  )
})

describe('compareReports: golden pairs', () => {
  it('vite-spa (default) against vite-spa-sourcemap (fail-on-medium)', () => {
    const result = compareReports(
      read('vite-spa/default.json'),
      read('vite-spa-sourcemap/fail-on-medium.json'),
    )

    expect(result.schemaVersions).toEqual({ base: 2, head: 2 })
    expect(result.outcome).toEqual({ base: false, head: true, change: 'now-failing' })
    const findings = findingsOf(result)
    expect(findings.added).toEqual([
      {
        ruleId: 'hardening/source-map-embedded-source',
        path: 'assets/index-[hash].js.map',
        head: {
          count: 1,
          severities: { informational: 1 },
          originalSeverities: { informational: 1 },
        },
      },
      {
        ruleId: 'hardening/source-map-policy',
        path: 'assets/index-[hash].js',
        head: { count: 1, severities: { medium: 1 }, originalSeverities: { medium: 1 } },
      },
    ])
    expect(findings.removed).toEqual([])
    expect(findings.changed).toEqual([])
    expect(findings.unchanged).toHaveLength(6)
    const metrics = metricsOf(result)
    expect(metrics.raw.script).toEqual({ base: 64979, head: 65022, delta: 43 })
    expect(metrics.gzip.status).toBe('compared')
    expect(metrics.brotli).toEqual({ status: 'unavailable' })
    expect(result.exposure).toMatchObject({
      base: { level: 'high', partial: false },
      head: { level: 'high', partial: false },
      change: 'unchanged',
      frameworks: { added: [], removed: [] },
      signals: [
        { ruleId: 'hardening/source-map-embedded-source', head: { level: 'high', findings: 1 } },
        { ruleId: 'hardening/source-map-policy', head: { level: 'high', findings: 1 } },
      ],
    })
    expect(result.notes).toEqual(['budgets-unavailable'])
  })

  it('the same build, default against fail-on-medium: only the outcome changes', () => {
    const result = compareReports(
      read('vite-spa-sourcemap/default.json'),
      read('vite-spa-sourcemap/fail-on-medium.json'),
    )

    expect(result.outcome.change).toBe('now-failing')
    expect(findingsOf(result)).toMatchObject({ added: [], removed: [], changed: [] })
  })

  it('nuxt-ssr against nuxt-generate: added and removed findings, frameworks kept', () => {
    const result = compareReports(read('nuxt-ssr/budgets.json'), read('nuxt-generate/budgets.json'))
    const findings = findingsOf(result)

    expect(findings.added.length + findings.removed.length).toBeGreaterThan(0)
    expect(result.exposure).toMatchObject({ frameworks: { added: [], removed: [] } })
    expect(limitsOf(result).map((item) => `${item.scope} ${item.kind} ${item.change}`)).toEqual([
      'script total unchanged',
      'script each unchanged',
      'style total unchanged',
      'html each changed',
      'all total unchanged',
    ])
  })
})

describe('compareReports: findings', () => {
  const findingOf = (report: Json, ruleId: string) =>
    must(must(report.audit).findings.find((item) => item.finding.ruleId === ruleId))
  const locationOf = (report: Json, ruleId: string) =>
    must(findingOf(report, ruleId).finding.location)

  it('matches the same file across builds with another content hash', () => {
    const base = read('vite-spa-sourcemap/default.json')
    const head = read('vite-spa-sourcemap/default.json', (report) => {
      for (const item of must(report.audit).findings) {
        const { location } = item.finding
        if (location !== undefined) location.file = location.file.replace('D1eu51MO', 'Zz9xYw8V')
      }
    })

    expect(findingsOf(compareReports(base, head))).toMatchObject({
      added: [],
      removed: [],
      changed: [],
    })
  })

  it('ignores the column and the message, but not the line', () => {
    const base = read('vite-spa-sourcemap/default.json', (report) => {
      locationOf(report, 'hardening/source-map-policy').line = 1
    })
    const sameLine = read('vite-spa-sourcemap/default.json', (report) => {
      const item = findingOf(report, 'hardening/source-map-policy')
      item.finding.location = { file: must(item.finding.location).file, line: 1, column: 99 }
      item.finding.message = 'Another message.'
    })
    const otherLine = read('vite-spa-sourcemap/default.json', (report) => {
      locationOf(report, 'hardening/source-map-policy').line = 2
    })

    expect(findingsOf(compareReports(base, sameLine))).toMatchObject({
      added: [],
      removed: [],
      changed: [],
    })
    expect(findingsOf(compareReports(base, otherLine))).toMatchObject({
      added: [{ ruleId: 'hardening/source-map-policy', line: 2 }],
      removed: [{ ruleId: 'hardening/source-map-policy', line: 1 }],
    })
  })

  it('keeps duplicates as a multiset, and reports another count as changed', () => {
    const base = read('vite-spa-sourcemap/default.json')
    const head = read('vite-spa-sourcemap/default.json', (report) => {
      must(report.audit).findings.push(
        structuredClone(findingOf(report, 'hardening/source-map-policy')),
      )
    })

    expect(findingsOf(compareReports(base, head))).toMatchObject({
      changed: [
        {
          ruleId: 'hardening/source-map-policy',
          base: { count: 1, severities: { medium: 1 } },
          head: { count: 2, severities: { medium: 2 } },
        },
      ],
    })
  })

  it('compares the effective severity and keeps the original one', () => {
    const base = read('vite-spa-sourcemap/default.json')
    const head = read('vite-spa-sourcemap/default.json', (report) => {
      const item = findingOf(report, 'hardening/source-map-policy')
      item.severity = 'high'
      item.override = { source: 'config', from: 'medium', to: 'high' }
    })

    expect(findingsOf(compareReports(base, head))).toMatchObject({
      changed: [
        {
          ruleId: 'hardening/source-map-policy',
          base: { severities: { medium: 1 }, originalSeverities: { medium: 1 } },
          head: { severities: { high: 1 }, originalSeverities: { medium: 1 } },
        },
      ],
    })
  })

  it('is unavailable when a report has no audit', () => {
    const head = read('vite-spa/default.json', (report) => {
      delete report.audit
      delete report.exposure
    })

    expect(compareReports(read('vite-spa/default.json'), head).findings).toEqual({
      status: 'unavailable',
    })
  })
})

describe('compareReports: metrics', () => {
  const metrics = (report: Json) => must(report.metrics)
  const withBrotli = (report: Json, version = '1.1.0', quality = 11) => {
    metrics(report).runtime.brotli = version
    metrics(report).runtime.brotliQuality = quality
    for (const total of [...Object.values(metrics(report).categories), metrics(report).all]) {
      total.brotli = Math.max(total.gzip - 1, 0)
    }
  }

  it('compares raw sizes always, and gzip only with the same zlib version and level', () => {
    const base = read('vite-spa/default.json')
    const otherZlib = read('vite-spa/default.json', (report) => {
      metrics(report).runtime.zlib = '1.2.11'
      metrics(report).all.gzip += 100
    })
    const otherLevel = read('vite-spa/default.json', (report) => {
      metrics(report).runtime.gzipLevel = 6
    })
    const result = metricsOf(compareReports(base, otherZlib))

    expect(result.raw.all.delta).toBe(0)
    expect(result.gzip).toEqual({ status: 'not-comparable', reasons: ['zlib-version'] })
    expect(metricsOf(compareReports(base, otherLevel)).gzip).toEqual({
      status: 'not-comparable',
      reasons: ['gzip-level'],
    })
  })

  it('takes deltas as head minus base', () => {
    const base = read('vite-spa/default.json')
    const head = read('vite-spa/default.json', (report) => {
      metrics(report).categories.script.gzip += 7
      metrics(report).all.gzip += 7
    })

    expect(metricsOf(compareReports(base, head)).gzip).toMatchObject({
      status: 'compared',
      sizes: { script: { delta: 7 }, all: { delta: 7 } },
    })
    expect(metricsOf(compareReports(head, base)).gzip).toMatchObject({
      sizes: { script: { delta: -7 } },
    })
  })

  it('compares Brotli only when both sides measured it with the same version and quality', () => {
    const plain = read('vite-spa/default.json')
    const brotli = read('vite-spa/default.json', (report) => {
      withBrotli(report)
    })
    const otherVersion = read('vite-spa/default.json', (report) => {
      withBrotli(report, '1.2.1')
    })
    const otherQuality = read('vite-spa/default.json', (report) => {
      withBrotli(report, '1.1.0', 5)
    })

    expect(metricsOf(compareReports(plain, brotli)).brotli).toEqual({ status: 'unavailable' })
    expect(metricsOf(compareReports(brotli, brotli)).brotli.status).toBe('compared')
    expect(metricsOf(compareReports(brotli, otherVersion)).brotli).toEqual({
      status: 'not-comparable',
      reasons: ['brotli-version'],
    })
    expect(metricsOf(compareReports(brotli, otherQuality)).brotli).toEqual({
      status: 'not-comparable',
      reasons: ['brotli-quality'],
    })
  })

  it('is unavailable, not not-comparable, when a side has no metrics', () => {
    const result = compareReports(
      v1('vite-spa-sourcemap.json'),
      read('vite-spa-sourcemap/default.json'),
    )

    expect(result.metrics).toEqual({ status: 'unavailable' })
    expect(result.notes).toEqual([
      'budgets-unavailable',
      'different-schema-versions',
      'exposure-unavailable',
      'metrics-unavailable',
    ])
  })
})

describe('compareReports: exposure', () => {
  const at = (level: Exposure['level'], partial = false, noSignals = false) =>
    read('vite-spa/default.json', (report) => {
      const exposure = must(report.exposure)
      exposure.level = level
      exposure.partial = partial
      if (noSignals) exposure.signals = []
      if (partial) exposure.incompleteAnalyzers = ['metadata']
    })

  it.each([
    ['low', 'high', 'increased'],
    ['high', 'medium', 'decreased'],
    ['none', 'none', 'unchanged'],
  ] as const)('%s to %s is %s when both assessments are complete', (from, to, change) => {
    expect(compareReports(at(from), at(to)).exposure).toMatchObject({ change })
  })

  it.each([
    ['a partial base', at('high', true), at('high')],
    ['a partial head', at('low'), at('high', true)],
    ['a not-assessed side', at('not-assessed', true, true), at('high')],
  ])('is not-comparable with %s, and still shows the levels and signals', (_case, base, head) => {
    const result = compareReports(base, head)

    expect(result.exposure).toMatchObject({ status: 'compared', change: 'not-comparable' })
    expect(result.notes).toContain('exposure-partial')
  })

  it('lists added signals and frameworks', () => {
    const result = compareReports(read('vite-spa/default.json'), read('nuxt-generate/default.json'))

    expect(result.exposure).toMatchObject({ frameworks: { added: ['nuxt'], removed: [] } })
    if (result.exposure.status !== 'compared') throw new Error('exposure')
    expect(
      result.exposure.signals.some(
        (signal) => signal.base === undefined && signal.head !== undefined,
      ),
    ).toBe(true)
  })
})

describe('compareReports: budgets', () => {
  const budgetsOf = (report: Json) => must(report.budgets)
  const limit = (report: Json, scope: string, kind: string) =>
    must(budgetsOf(report).limits.find((item) => item.scope === scope && item.kind === kind))

  it('reports a status change, with the measured delta', () => {
    const base = read('vite-spa/budgets.json', (report) => {
      Object.assign(limit(report, 'style', 'total'), { status: 'within', measured: 98 })
    })
    const head = read('vite-spa/budgets.json', (report) => {
      Object.assign(limit(report, 'style', 'total'), { status: 'exceeded', measured: 2000000 })
      budgetsOf(report).status = 'exceeded'
    })

    expect(limitsOf(compareReports(base, head)).find((item) => item.scope === 'style')).toEqual({
      scope: 'style',
      kind: 'total',
      change: 'changed',
      base: { scope: 'style', kind: 'total', limit: 1000000, status: 'within', measured: 98 },
      head: {
        scope: 'style',
        kind: 'total',
        limit: 1000000,
        status: 'exceeded',
        measured: 2000000,
      },
      delta: 1999902,
    })
  })

  it.each([
    [
      'another compression',
      (report: Json) => {
        budgetsOf(report).compression = 'gzip'
      },
      ['compression'],
    ],
    [
      'another limit',
      (report: Json) => {
        limit(report, 'script', 'total').limit = 5
      },
      ['limit'],
    ],
    [
      'not-measured',
      (report: Json) => {
        for (const item of budgetsOf(report).limits) {
          item.status = 'not-measured'
          delete item.measured
          delete item.violations
        }
        budgetsOf(report).status = 'not-measured'
      },
      ['not-measured'],
    ],
  ] as const)('is not-comparable with %s', (_case, change, reasons) => {
    const result = limitsOf(
      compareReports(read('vite-spa/budgets.json'), read('vite-spa/budgets.json', change)),
    )
    const script = result.find((item) => item.scope === 'script' && item.kind === 'total')

    expect(script).toMatchObject({ change: 'not-comparable', reasons })
    expect(script?.base?.limit).toBeDefined()
  })

  it('reports limits only one side has as added or removed', () => {
    const base = read('vite-spa/budgets.json', (report) => {
      budgetsOf(report).limits = budgetsOf(report).limits.filter((item) => item.scope !== 'html')
    })
    const head = read('vite-spa/budgets.json', (report) => {
      budgetsOf(report).limits = budgetsOf(report).limits.filter((item) => item.scope !== 'all')
    })

    expect(
      limitsOf(compareReports(base, head)).map(
        (item) => `${item.scope} ${item.kind} ${item.change}`,
      ),
    ).toEqual([
      'script total unchanged',
      'script each unchanged',
      'style total unchanged',
      'html each added',
      'all total removed',
    ])
  })

  it.each([
    ['base', 'vite-spa/default.json', 'vite-spa/budgets.json'],
    ['head', 'vite-spa/budgets.json', 'vite-spa/default.json'],
  ])(
    'is unavailable, with no limit added or removed, when the %s report has no budgets',
    (_side, base, head) => {
      const result = compareReports(read(base), read(head))

      // `budgets` is optional in version 2: its absence says nothing about limits.
      expect(result.schemaVersions).toEqual({ base: 2, head: 2 })
      expect(result.budgets).toEqual({ status: 'unavailable' })
      expect(JSON.stringify(result)).not.toMatch(/"change":"(?:added|removed)"/)
      expect(result.notes).toContain('budgets-unavailable')
    },
  )

  it('is unavailable without budgets on either side, or with a version 1 report', () => {
    expect(
      compareReports(read('vite-spa/default.json'), read('vite-spa/default.json')).budgets,
    ).toEqual({ status: 'unavailable' })
    expect(
      compareReports(v1('vite-spa-sourcemap.json'), read('vite-spa/budgets.json')).budgets,
    ).toEqual({ status: 'unavailable' })
  })

  it('names the compression of both sides when both have budgets', () => {
    const result = compareReports(read('vite-spa/budgets.json'), read('nuxt-ssr/budgets.json'))

    expect(result.budgets).toMatchObject({
      status: 'compared',
      compression: { base: 'none', head: 'none' },
    })
  })
})

describe('compareReports: determinism and immutability', () => {
  it('gives the same result twice, frozen, and leaves both reports as they were', () => {
    const base = golden('nuxt-ssr/budgets.json') as unknown as Report
    const head = golden('nuxt-generate/budgets.json') as unknown as Report
    const before = JSON.stringify([base, head])
    const first = compareReports(base, head)
    const second = compareReports(base, head)
    const frozen = (value: unknown): boolean =>
      typeof value !== 'object' || value === null
        ? true
        : Object.isFrozen(value) && Object.values(value).every(frozen)

    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    expect(frozen(first)).toBe(true)
    expect(JSON.stringify([base, head])).toBe(before)
    expect(Object.isFrozen(base)).toBe(false)
    expect(Object.isFrozen(must(base.budgets).limits[0])).toBe(false)
  })
})
