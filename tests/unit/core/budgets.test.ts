import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import {
  createAnalyzerRegistry,
  createBudgetAnalyzer,
  createReport,
  measureBundle,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { BudgetCompression, Budgets, Evidence, Finding } from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

// Expected sizes are computed here with zlib directly, independently of core.
function size(content: string, compression: BudgetCompression): number {
  const bytes = Buffer.from(content)
  if (compression === 'none') {
    return bytes.length
  }
  if (compression === 'gzip') {
    return gzipSync(bytes, { level: 9 }).length
  }
  return brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 11,
    },
  }).length
}

const A = 'export const a = "' + 'a'.repeat(400) + '"'
const B = 'export const b = ' + JSON.stringify(Array.from({ length: 50 }, (_, i) => i * 7919))
const CSS = 'body{color:red}'.repeat(10)
const files: MemoryFile[] = [
  script('assets/a.js', A),
  script('assets/b.js', B),
  { path: 'assets/a.css', kind: 'style', content: CSS },
  { path: 'index.html', kind: 'html', content: '<html></html>' },
  { path: 'logo.svg', kind: 'asset', content: '<svg></svg>' },
  { path: 'robots.txt', kind: 'other', content: 'User-agent: *' },
  { path: 'assets/a.js.map', kind: 'sourcemap', content: '{"version":3}'.repeat(100) },
]

async function analyze(budgets: Budgets, input: readonly MemoryFile[] = files): Promise<Finding[]> {
  const { findings } = await createBudgetAnalyzer().analyze({
    build: memoryBuild(input),
    config: resolveConfig({ budgets }),
  })
  return [...findings]
}

function measurements(evidence: readonly Evidence[] | undefined): string[] {
  return (evidence ?? []).map((e) =>
    e.kind === 'measurement'
      ? `${e.metric}=${String(e.value)}${e.limit === undefined ? '' : `/${String(e.limit)}`}`
      : `artifact ${e.kind === 'artifact' ? e.path : ''}`,
  )
}

describe('measureBundle', () => {
  it.each<BudgetCompression>(['none', 'gzip', 'brotli'])(
    'always reports raw sizes and the %s size',
    async (compression) => {
      const result = await measureBundle(memoryBuild(files), { compression })

      expect(result.compression).toBe(compression)
      expect(result.artifacts.map((a) => [a.path, a.category, a.raw, a.compressed])).toEqual([
        [
          'assets/a.css',
          'style',
          CSS.length,
          compression === 'none' ? undefined : size(CSS, compression),
        ],
        [
          'assets/a.js',
          'script',
          A.length,
          compression === 'none' ? undefined : size(A, compression),
        ],
        [
          'assets/b.js',
          'script',
          B.length,
          compression === 'none' ? undefined : size(B, compression),
        ],
        [
          'index.html',
          'html',
          13,
          compression === 'none' ? undefined : size('<html></html>', compression),
        ],
        [
          'logo.svg',
          'asset',
          11,
          compression === 'none' ? undefined : size('<svg></svg>', compression),
        ],
        [
          'robots.txt',
          'other',
          13,
          compression === 'none' ? undefined : size('User-agent: *', compression),
        ],
      ])
    },
  )

  it('excludes source maps and counts every other artifact in exactly one category', async () => {
    const result = await measureBundle(memoryBuild(files), { compression: 'none' })
    const categories = Object.values(result.categories)

    expect(result.artifacts.map((a) => a.path)).not.toContain('assets/a.js.map')
    expect(categories.reduce((n, c) => n + c.artifacts, 0)).toBe(result.all.artifacts)
    expect(categories.reduce((n, c) => n + c.raw, 0)).toBe(result.all.raw)
    expect(result.all).toEqual({
      artifacts: 6,
      raw: A.length + B.length + CSS.length + 13 + 11 + 13,
    })
  })

  it('records the compression runtime', async () => {
    const { runtime } = await measureBundle(memoryBuild(files))

    expect(runtime).toMatchObject({
      node: process.versions.node,
      zlib: process.versions.zlib,
      gzipLevel: 9,
      brotliQuality: 11,
    })
  })

  it("defaults to gzip, and reads no artifact for 'none'", async () => {
    const build = memoryBuild(files)
    const readBytes = vi.spyOn(build, 'readBytes')
    const readText = vi.spyOn(build, 'readText')

    expect((await measureBundle(build)).compression).toBe('gzip')
    readBytes.mockClear()
    await measureBundle(build, { compression: 'none' })
    expect(readBytes).not.toHaveBeenCalled()
    expect(readText).not.toHaveBeenCalled()
  })
})

describe('createBudgetAnalyzer', () => {
  it('declares one medium performance rule and is required by default', () => {
    const analyzer = createBudgetAnalyzer()

    expect(analyzer.id).toBe('budgets')
    expect(analyzer.required).toBe(true)
    expect(createBudgetAnalyzer({ required: false }).required).toBe(false)
    expect(analyzer.rules).toEqual([
      expect.objectContaining({
        id: 'performance/budget-exceeded',
        pillar: 'performance',
        defaultSeverity: 'medium',
      }),
    ])
  })

  it('reads no artifact and reports nothing without limits', async () => {
    for (const budgets of [{}, { compression: 'brotli' } as const, { script: {} }]) {
      const build = memoryBuild(files)
      const readBytes = vi.spyOn(build, 'readBytes')
      const readText = vi.spyOn(build, 'readText')
      const { findings } = await createBudgetAnalyzer().analyze({
        build,
        config: resolveConfig({ budgets }),
      })

      expect(findings).toEqual([])
      expect(readBytes).not.toHaveBeenCalled()
      expect(readText).not.toHaveBeenCalled()
    }
  })

  describe.each<BudgetCompression>(['none', 'gzip', 'brotli'])('with %s sizes', (compression) => {
    const scriptTotal = size(A, compression) + size(B, compression)
    const largest = Math.max(size(A, compression), size(B, compression))
    const label = compression === 'none' ? 'raw' : compression

    it.each([
      ['just below', scriptTotal - 1, true],
      ['exactly equal', scriptTotal, false],
      ['just above', scriptTotal + 1, false],
    ])('checks a total limit %s the size', async (_case, limit, exceeded) => {
      const findings = await analyze({ compression, script: { total: limit } })

      expect(findings.length).toBe(exceeded ? 1 : 0)
      if (exceeded) {
        expect(findings[0]).toMatchObject({
          ruleId: 'performance/budget-exceeded',
          severity: 'medium',
          confidence: 'high',
          message: `The ${label} size of all script artifacts is ${String(scriptTotal)} bytes, over the budget of ${String(limit)} bytes (2 artifacts).`,
        })
        expect(measurements(findings[0]?.evidence)).toEqual([
          `script-total-${label}=${String(scriptTotal)}/${String(limit)}`,
        ])
      }
    })

    it.each([
      ['just below', largest - 1, true],
      ['exactly equal', largest, false],
      ['just above', largest + 1, false],
    ])('checks an each limit %s the largest size', async (_case, limit, exceeded) => {
      const findings = await analyze({ compression, script: { each: limit } })

      expect(findings.length).toBe(exceeded ? 1 : 0)
    })
  })

  it('checks total and each independently', async () => {
    const totalOnly = await analyze({ compression: 'none', script: { total: 1, each: 100_000 } })
    const eachOnly = await analyze({ compression: 'none', script: { total: 100_000, each: 1 } })

    expect(totalOnly.map((f) => measurements(f.evidence)[0])).toEqual([
      `script-total-raw=${String(A.length + B.length)}/1`,
    ])
    expect(eachOnly.map((f) => measurements(f.evidence)[0])).toEqual(['script-each-violations=2'])
  })

  it('never counts source maps', async () => {
    const all = A.length + B.length + CSS.length + 13 + 11 + 13

    expect(await analyze({ compression: 'none', all: { total: all } })).toEqual([])
    expect(
      (await analyze({ compression: 'none', all: { total: all - 1 } })).map((f) => f.message),
    ).toEqual([
      `The raw size of all artifacts is ${String(all)} bytes, over the budget of ${String(all - 1)} bytes (6 artifacts).`,
    ])
  })

  it('counts every artifact exactly once in all.total, including other artifacts', async () => {
    const [finding] = await analyze({ compression: 'none', all: { total: 1 } })

    expect(measurements(finding?.evidence)).toEqual([
      `all-total-raw=${String(A.length + B.length + CSS.length + 37)}/1`,
    ])
  })

  it('aggregates each violations into one finding with at most five examples', async () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      script(`chunk-${String(i)}.js`, 'x'.repeat(100 + i * 10)),
    )
    const findings = await analyze({ compression: 'none', script: { each: 50 } }, many)

    expect(findings).toHaveLength(1)
    expect(findings[0]?.message).toBe(
      '7 script artifacts are over the per-artifact budget of 50 raw bytes; the 5 largest are listed.',
    )
    expect(measurements(findings[0]?.evidence)).toEqual([
      'script-each-violations=7',
      'artifact chunk-6.js',
      'script-each-raw=160/50',
      'artifact chunk-5.js',
      'script-each-raw=150/50',
      'artifact chunk-4.js',
      'script-each-raw=140/50',
      'artifact chunk-3.js',
      'script-each-raw=130/50',
      'artifact chunk-2.js',
      'script-each-raw=120/50',
    ])
  })

  it('reports one finding per exceeded limit, in a fixed order', async () => {
    const findings = await analyze({
      compression: 'none',
      script: { total: 1, each: 1 },
      style: { total: 1 },
      html: { each: 1 },
      asset: { total: 1 },
      all: { total: 1 },
    })

    expect(findings.map((f) => measurements(f.evidence)[0]?.split('=')[0])).toEqual([
      'script-total-raw',
      'script-each-violations',
      'style-total-raw',
      'html-each-violations',
      'asset-total-raw',
      'all-total-raw',
    ])
  })
})

describe('budget analyzer in an audit', () => {
  async function audit(failOn: 'critical' | 'medium', fail = false) {
    const base = memoryBuild(files)
    const build = fail ? { ...base, readBytes: () => Promise.reject(new Error('EIO')) } : base
    const result = await runAudit({
      registry: createAnalyzerRegistry([createBudgetAnalyzer()]),
      build,
      config: resolveConfig({ failOn, budgets: { script: { total: 1 } } }),
    })
    return { result, report: createReport({ build, audit: result }) }
  }

  it('follows failOn like every other finding', async () => {
    expect((await audit('critical')).report.outcome.failBuild).toBe(false)
    expect((await audit('medium')).report.outcome.failBuild).toBe(true)
  })

  it('makes the audit incomplete when measuring fails, because it is required', async () => {
    const { result, report } = await audit('critical', true)

    expect(result.status).toBe('incomplete')
    expect(report.outcome.reasons.map((reason) => reason.code)).toEqual(['audit-incomplete'])
  })
})
