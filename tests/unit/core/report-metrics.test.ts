// Phase 9 STEP 1: bundle metrics in the report (schema v2), and the unchanged
// schema of version 1.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import {
  createReport,
  formatJsonReport,
  measureBundleMetrics,
  measureReportMetrics,
  REPORT_SCHEMA,
  REPORT_SCHEMA_V1,
  REPORT_SCHEMA_VERSION,
} from '@framework-shield/core'
import type { BuildContext, BundleMetrics, Report, ReportV1 } from '@framework-shield/core'
import { Ajv } from 'ajv'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { memoryBuild } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

// Counts the Brotli compressions of Core, to show that none runs unless asked.
const zlibCalls = vi.hoisted(() => ({ brotli: 0, gzip: 0 }))
vi.mock('node:zlib', async (importOriginal) => {
  const zlib = await importOriginal<typeof import('node:zlib')>()
  return {
    ...zlib,
    brotliCompress: ((...args: Parameters<typeof zlib.brotliCompress>) => {
      zlibCalls.brotli += 1
      zlib.brotliCompress(...args)
    }) as typeof zlib.brotliCompress,
    gzip: ((...args: Parameters<typeof zlib.gzip>) => {
      zlibCalls.gzip += 1
      zlib.gzip(...args)
    }) as typeof zlib.gzip,
  }
})

const FIXTURES = fileURLToPath(new URL('fixtures/', import.meta.url))
const ajv = new Ajv({ strict: true, allErrors: true })
const validateV2 = ajv.compile(REPORT_SCHEMA)
const validateV1 = ajv.compile(REPORT_SCHEMA_V1)

const FILES: readonly MemoryFile[] = [
  { path: 'index.html', kind: 'html', content: '<!doctype html><title>x</title>'.repeat(20) },
  { path: 'assets/app.js', kind: 'script', content: 'console.log("app");'.repeat(50) },
  { path: 'assets/vendor.js', kind: 'script', content: 'export const v = 1;'.repeat(80) },
  { path: 'assets/app.css', kind: 'style', content: 'body{color:red}'.repeat(30) },
  { path: 'assets/logo.svg', kind: 'asset', content: '<svg></svg>'.repeat(10) },
  { path: 'robots.txt', kind: 'other', content: 'User-agent: *\n' },
  { path: 'assets/app.js.map', kind: 'sourcemap', content: '{"version":3,"sources":[]}' },
]

const gzipSize = (text: string) => gzipSync(Buffer.from(text), { level: 9 }).length
const brotliSize = (text: string) =>
  brotliCompressSync(Buffer.from(text), {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 11,
    },
  }).length

/** The expected totals of `kinds`, computed here with zlib, independently of Core. */
function expected(kinds: readonly string[], brotli: boolean) {
  const files = FILES.filter((file) => kinds.includes(file.kind))
  const texts = files.map((file) => file.content as string)
  return {
    artifacts: files.length,
    raw: texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    gzip: texts.reduce((sum, text) => sum + gzipSize(text), 0),
    ...(brotli ? { brotli: texts.reduce((sum, text) => sum + brotliSize(text), 0) } : {}),
  }
}

describe('measureBundleMetrics', () => {
  it('measures raw and gzip sizes per category, without source maps, and no Brotli by default', async () => {
    zlibCalls.brotli = 0
    zlibCalls.gzip = 0
    const metrics = await measureBundleMetrics(memoryBuild(FILES))

    expect(metrics.categories).toEqual({
      script: expected(['script'], false),
      style: expected(['style'], false),
      html: expected(['html'], false),
      asset: expected(['asset'], false),
      other: expected(['other'], false),
    })
    expect(metrics.all).toEqual(expected(['script', 'style', 'html', 'asset', 'other'], false))
    expect(metrics.runtime).toEqual({
      node: process.versions.node,
      zlib: process.versions.zlib,
      brotli: process.versions.brotli,
      gzipLevel: 9,
    })
    // Six artifacts (the source map is not measured), gzip only.
    expect(zlibCalls).toEqual({ brotli: 0, gzip: 6 })
  })

  it('measures Brotli sizes only when asked, with quality 11', async () => {
    zlibCalls.brotli = 0
    const metrics = await measureBundleMetrics(memoryBuild(FILES), { brotli: true })

    expect(metrics.all).toEqual(expected(['script', 'style', 'html', 'asset', 'other'], true))
    expect(metrics.categories.script).toEqual(expected(['script'], true))
    expect(metrics.runtime.brotliQuality).toBe(11)
    expect(zlibCalls.brotli).toBe(6)
  })

  it('reports an empty category as zeros, with Brotli only when measured', async () => {
    const build = memoryBuild([{ path: 'a.js', kind: 'script', content: 'x' }])

    expect((await measureBundleMetrics(build)).categories.asset).toEqual({
      artifacts: 0,
      raw: 0,
      gzip: 0,
    })
    expect((await measureBundleMetrics(build, { brotli: true })).categories.asset).toEqual({
      artifacts: 0,
      raw: 0,
      gzip: 0,
      brotli: 0,
    })
  })

  it('contains no path or content of the build', async () => {
    const text = JSON.stringify(await measureBundleMetrics(memoryBuild(FILES), { brotli: true }))

    for (const file of FILES) {
      expect(text).not.toContain(file.path)
    }
    expect(text).not.toContain('console.log')
    expect(text).not.toContain('/build')
  })
})

describe('measureReportMetrics', () => {
  function unreadable(error: Error): BuildContext {
    const build = memoryBuild([{ path: 'a.js', kind: 'script', content: 'x' }])
    return { ...build, readBytes: () => Promise.reject(error) }
  }

  it('returns undefined when an artifact cannot be read, instead of an error with its path', async () => {
    const error = Object.assign(new Error("EACCES: permission denied, open '/abs/a.js'"), {
      code: 'EACCES',
    })

    await expect(measureReportMetrics(unreadable(error))).resolves.toBeUndefined()
  })

  it('throws any other error', async () => {
    await expect(measureReportMetrics(unreadable(new TypeError('a bug')))).rejects.toThrow('a bug')
  })

  it('returns the metrics otherwise', async () => {
    const build = memoryBuild(FILES)

    expect(await measureReportMetrics(build)).toEqual(await measureBundleMetrics(build))
  })
})

describe('createReport with metrics (schema version 2)', () => {
  const build = memoryBuild(FILES)

  it('is version 2', () => {
    expect(REPORT_SCHEMA_VERSION).toBe(2)
    expect(createReport({ build }).schemaVersion).toBe(2)
  })

  it('has no metrics without the option, and stays valid', () => {
    const report = createReport({ build })

    expect('metrics' in report).toBe(false)
    expect(createReport({ build, metrics: undefined })).toEqual(report)
    expect(validateV2(JSON.parse(formatJsonReport(report)))).toBe(true)
  })

  it('puts the metrics after build, valid with and without Brotli', async () => {
    for (const brotli of [false, true]) {
      const metrics = await measureBundleMetrics(build, { brotli })
      const report = createReport({ build, metrics })
      const json = JSON.parse(formatJsonReport(report)) as Record<string, unknown>

      expect(Object.keys(json)).toEqual([
        'schemaVersion',
        'outcome',
        'build',
        'metrics',
        'diagnostics',
        'timings',
      ])
      expect(json['metrics']).toEqual(metrics)
      expect(validateV2(json), JSON.stringify(validateV2.errors)).toBe(true)
    }
  })

  it('copies only the fields of the schema, and freezes them', async () => {
    const metrics = await measureBundleMetrics(build)
    const extended = {
      ...metrics,
      extra: 1,
      runtime: { ...metrics.runtime, extra: 'x' },
      all: { ...metrics.all, extra: 2 },
    } as unknown as BundleMetrics
    const report = createReport({ build, metrics: extended })

    expect(report.metrics).toEqual(metrics)
    expect(Object.isFrozen(report.metrics?.all)).toBe(true)
    expect(validateV2(JSON.parse(formatJsonReport(report)))).toBe(true)
  })

  it('is deterministic for the same build and runtime', async () => {
    const first = formatJsonReport(
      createReport({ build, metrics: await measureBundleMetrics(build) }),
    )
    const second = formatJsonReport(
      createReport({ build, metrics: await measureBundleMetrics(build) }),
    )

    expect(second).toBe(first)
  })
})

describe('REPORT_SCHEMA: metrics', () => {
  async function reportJson(brotli: boolean) {
    const build = memoryBuild(FILES)
    const metrics = await measureBundleMetrics(build, { brotli })
    return JSON.parse(formatJsonReport(createReport({ build, metrics }))) as {
      metrics: {
        runtime: Record<string, unknown>
        categories: Record<string, Record<string, unknown>>
        all: Record<string, unknown>
      }
    }
  }

  it('tells a Brotli size that was not measured (absent) from a measured size of 0', async () => {
    const measured = await reportJson(true)
    measured.metrics.categories['asset'] = { artifacts: 0, raw: 0, gzip: 0, brotli: 0 }
    expect(validateV2(measured)).toBe(true)

    const notMeasured = await reportJson(false)
    notMeasured.metrics.categories['asset'] = { artifacts: 0, raw: 0, gzip: 0, brotli: 0 }
    expect(validateV2(notMeasured)).toBe(false)
  })

  it.each<[string, (metrics: Awaited<ReturnType<typeof reportJson>>['metrics']) => void, boolean]>([
    ['a Brotli quality without Brotli sizes', (m) => (m.runtime['brotliQuality'] = 11), false],
    ['Brotli sizes without a Brotli quality', (m) => delete m.runtime['brotliQuality'], true],
    ['one category without its Brotli size', (m) => delete m.categories['style']?.['brotli'], true],
    ['a negative size', (m) => (m.all['raw'] = -1), false],
    ['a fractional size', (m) => (m.all['gzip'] = 1.5), false],
    ['an unknown total field', (m) => (m.all['zstd'] = 1), false],
    ['an unknown category', (m) => (m.categories['font'] = { ...m.all }), false],
    ['a missing category', (m) => delete m.categories['other'], false],
    ['an empty zlib version', (m) => (m.runtime['zlib'] = ''), false],
    ['a gzip level out of range', (m) => (m.runtime['gzipLevel'] = 10), false],
  ])('rejects %s', async (_case, change, brotli) => {
    const report = await reportJson(brotli)
    change(report.metrics)

    expect(validateV2(report)).toBe(false)
  })
})

describe('REPORT_SCHEMA_V1', () => {
  it('is the schema of version 1, unchanged', () => {
    const before = JSON.parse(
      readFileSync(join(FIXTURES, 'report-schema-v1.json'), 'utf8'),
    ) as unknown

    expect(JSON.parse(JSON.stringify(REPORT_SCHEMA_V1))).toEqual(before)
  })

  // Version 1 reports: golden reports committed before version 2, with the
  // durationMs values that a real report has (the golden files leave them out).
  const v1Reports = readdirSync(join(FIXTURES, 'report-v1')).sort()

  it.each(v1Reports)('describes the version 1 report %s, which schema 2 rejects', (name) => {
    const report = JSON.parse(readFileSync(join(FIXTURES, 'report-v1', name), 'utf8')) as {
      schemaVersion: number
    }

    expect(report.schemaVersion).toBe(1)
    expect(validateV1(report), JSON.stringify(validateV1.errors)).toBe(true)
    expect(validateV2(report)).toBe(false)
  })

  it('rejects a version 2 report, with or without metrics', async () => {
    const build = memoryBuild(FILES)
    const plain = JSON.parse(formatJsonReport(createReport({ build }))) as unknown
    const withMetrics = JSON.parse(
      formatJsonReport(createReport({ build, metrics: await measureBundleMetrics(build) })),
    ) as unknown

    expect(validateV1(plain)).toBe(false)
    expect(validateV1(withMetrics)).toBe(false)
  })

  it('types a version 1 report as Report without the version 2 fields, with schemaVersion 1', () => {
    expectTypeOf<ReportV1['schemaVersion']>().toEqualTypeOf<1>()
    expectTypeOf<ReportV1>().not.toHaveProperty('metrics')
    expectTypeOf<ReportV1>().not.toHaveProperty('exposure')
    expectTypeOf<ReportV1>().not.toHaveProperty('budgets')
    expectTypeOf<Omit<ReportV1, 'schemaVersion'>>().toEqualTypeOf<
      Omit<Report, 'schemaVersion' | 'metrics' | 'exposure' | 'budgets'>
    >()
  })
})
