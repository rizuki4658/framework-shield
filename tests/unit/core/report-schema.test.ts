import {
  createAnalyzerRegistry,
  createFingerprintAnalyzer,
  createReport,
  formatJsonReport,
  REPORT_SCHEMA,
  resolveConfig,
  runAudit,
  runOptimization,
} from '@framework-shield/core'
import type {
  Analyzer,
  AuditStatus,
  BuildContext,
  OptimizationMode,
  OptimizationStatus,
  OutcomeReason,
  Report,
  ReportAudit,
  ReportOptimization,
  ReportTimings,
  WriteStatus,
} from '@framework-shield/core'
import { Ajv } from 'ajv'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'

const validate = new Ajv({ strict: true, allErrors: true }).compile(REPORT_SCHEMA)

function isValid(value: unknown): boolean {
  return validate(value)
}

/** The JSON form, which is what the schema describes. */
function json(report: Report): unknown {
  return JSON.parse(formatJsonReport(report))
}

const build: BuildContext = memoryBuild([
  script('assets/a.js', 'window.__TEST__ = 1;  '),
  script('assets/b.js', 'b  =  2'),
  { path: 'assets/b.js.map', kind: 'sourcemap', content: '{}' },
  { path: 'index.html', kind: 'html', content: '<script src="/assets/a.js"></script>' },
])

const findingAnalyzer: Analyzer = {
  id: 'everything',
  required: true,
  rules: [
    {
      id: 'hardening/everything',
      pillar: 'hardening',
      title: 'Everything',
      description: 'Reports every kind of evidence.',
      defaultSeverity: 'critical',
    },
  ],
  analyze: () =>
    Promise.resolve({
      findings: [
        {
          ruleId: 'hardening/everything',
          pillar: 'hardening',
          severity: 'critical',
          confidence: 'high',
          message: 'Everything.',
          location: { file: '/build/assets/a.js', line: 1, column: 2 },
          evidence: [
            { kind: 'measurement', metric: 'size', value: 3.5, unit: 'bytes', limit: 2 },
            { kind: 'artifact', path: 'assets/b.js.map' },
          ],
          remediation: { summary: 'Fix it.', safety: 'review', docsUrl: 'https://example.com' },
        },
      ],
      diagnostics: [
        {
          level: 'warning',
          code: 'outside',
          message: 'Outside.' as never,
          file: '/elsewhere/x.js',
        },
      ],
    }),
}

const brokenAnalyzer: Analyzer = {
  id: 'broken',
  required: true,
  rules: [
    {
      id: 'quality/broken',
      pillar: 'quality',
      title: 'Broken',
      description: 'Always fails.',
      defaultSeverity: 'low',
    },
  ],
  analyze: () => Promise.reject(new Error('boom')),
}

const fingerprint = createFingerprintAnalyzer({
  id: 'test-fingerprint',
  required: false,
  rules: [
    {
      id: 'fingerprint/test-runtime',
      pillar: 'fingerprint',
      title: 'Test runtime',
      description: 'The test runtime is identifiable.',
      defaultSeverity: 'low',
    },
  ],
  signatures: [
    {
      id: 'test-global',
      ruleId: 'fingerprint/test-runtime',
      description: 'The test global is present.',
      artifactKinds: ['script'],
      pattern: '__TEST__',
      confidence: 'high',
      runtimeRequired: true,
    },
  ],
})

async function scenario(name: string): Promise<Report> {
  const audit = (analyzers: Analyzer[], config = {}) =>
    runAudit({
      registry: createAnalyzerRegistry(analyzers),
      build,
      config: resolveConfig({ ...config, rules: { 'quality/unknown': 'off' } }),
    })
  const optimize = (optimizeEnabled: boolean, failWrite = false) =>
    runOptimization({
      optimizers: [
        {
          id: 'strip-spaces',
          safety: 'safe',
          artifactKinds: ['script', 'html'],
          optimize: ({ content }) => Promise.resolve(content.replace(/ {2}/g, ' ')),
        },
        {
          id: 'failing',
          safety: 'safe',
          artifactKinds: ['script'],
          optimize: () => Promise.reject(new Error('nope')),
        },
      ],
      build,
      config: resolveConfig({ optimize: optimizeEnabled }),
      writer: { write: () => (failWrite ? Promise.reject(new Error('EIO')) : Promise.resolve()) },
    })

  switch (name) {
    case 'empty':
      return createReport({ build })
    case 'passed audit with fingerprint':
      return createReport({ build, audit: await audit([fingerprint]) })
    case 'failed audit with every evidence kind':
      return createReport({
        build,
        audit: await audit([findingAnalyzer, fingerprint], { failOn: 'high' }),
        generatedAt: '2026-12-17T08:30:00+07:00',
        secrets: ['__TEST__'],
      })
    case 'overridden severities':
      return createReport({
        build,
        audit: await runAudit({
          registry: createAnalyzerRegistry([findingAnalyzer]),
          build,
          config: resolveConfig({ rules: { 'hardening/everything': 'low' } }),
        }),
      })
    case 'incomplete audit':
      return createReport({ build, audit: await audit([brokenAnalyzer, fingerprint]) })
    case 'skipped audit':
      return createReport({ build, audit: await audit([fingerprint], { audit: false }) })
    case 'dry run':
      return createReport({ build, optimization: await optimize(false) })
    case 'applied':
      return createReport({ build, optimization: await optimize(true) })
    case 'writer failure':
      return createReport({
        build,
        audit: await audit([brokenAnalyzer]),
        optimization: await optimize(true, true),
      })
    default:
      throw new Error(`unknown scenario ${name}`)
  }
}

const SCENARIOS = [
  'empty',
  'passed audit with fingerprint',
  'failed audit with every evidence kind',
  'overridden severities',
  'incomplete audit',
  'skipped audit',
  'dry run',
  'applied',
  'writer failure',
]

describe('REPORT_SCHEMA', () => {
  it('is a valid draft-07 schema in Ajv strict mode', () => {
    expect(validate).toBeTypeOf('function')
  })

  it.each(SCENARIOS)('validates the JSON report of: %s', async (name) => {
    const report = json(await scenario(name))

    expect(isValid(report), JSON.stringify(validate.errors, null, 2)).toBe(true)
  })

  it('covers every outcome reason and optional field in the scenarios', async () => {
    const reports = await Promise.all(SCENARIOS.map(scenario))
    const all = JSON.stringify(reports.map((report) => json(report)))

    for (const fragment of [
      '"audit-failed"',
      '"audit-incomplete"',
      '"optimization-write-failed"',
      '"override"',
      '"generatedAt"',
      '"kind":"snippet"',
      '"kind":"measurement"',
      '"kind":"artifact"',
      '"limit"',
      '"docsUrl"',
      '"code":"path-removed"',
      '"unknownRuleIds":["quality/unknown"]',
    ]) {
      expect(all).toContain(fragment)
    }
  })

  describe('rejects', () => {
    let valid: unknown
    async function base(): Promise<unknown> {
      valid ??= json(await scenario('failed audit with every evidence kind'))
      return structuredClone(valid)
    }

    /** Sets the value at `path`; `undefined` deletes it. */
    function set(target: unknown, path: readonly (string | number)[], value: unknown): void {
      const parent = path
        .slice(0, -1)
        .reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], target)
      const container = parent as Record<string | number, unknown>
      const key = path[path.length - 1] as string | number
      if (value === undefined) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- test helper
        delete container[key]
      } else {
        container[key] = value
      }
    }

    // The base report has a critical hardening finding first, then a low fingerprint finding.
    const finding = ['audit', 'findings', 0, 'finding']
    const location = [...finding, 'location']

    it.each<[string, (string | number)[], unknown]>([
      ['unknown top-level properties', ['extra'], true],
      ['a missing schemaVersion', ['schemaVersion'], undefined],
      ['schema version 1', ['schemaVersion'], 1],
      ['another schemaVersion', ['schemaVersion'], 3],
      ['a missing outcome', ['outcome'], undefined],
      ['unknown outcome reasons', ['outcome', 'reasons', 0], { code: 'other', message: 'x' }],
      ['an absolute path', [...location, 'file'], '/abs/a.js'],
      ['a Windows drive path', [...location, 'file'], 'C:/a.js'],
      ['a backslash path', [...location, 'file'], 'a\\b.js'],
      ['a traversal', [...location, 'file'], 'a/../../b.js'],
      ['line 0', [...location, 'line'], 0],
      ['critical with medium confidence', [...finding, 'confidence'], 'medium'],
      [
        'critical fingerprint findings',
        ['audit', 'findings', 1, 'finding', 'severity'],
        'critical',
      ],
      ['a rule id of another pillar', [...finding, 'ruleId'], 'quality/x'],
      ['unknown evidence kinds', [...finding, 'evidence', 0, 'kind'], 'other'],
      ['unknown finding properties', [...finding, 'secret'], 'x'],
      ['an invalid generatedAt', ['timings', 'generatedAt'], 'yesterday'],
      ['negative sizes', ['build', 'totalSize'], -1],
      ['unknown audit statuses', ['audit', 'status'], 'ok'],
    ])('%s', async (_case, path, value) => {
      const report = await base()
      expect(isValid(report)).toBe(true)
      set(report, path, value)

      expect(isValid(report)).toBe(false)
    })
  })

  it('declares the same properties and enums as the TypeScript types', () => {
    type Props<T extends { properties: object }> = keyof T['properties']
    type Enum<T extends { enum: readonly unknown[] }> = T['enum'][number]
    type Schema = (typeof REPORT_SCHEMA)['properties']
    type Audit = Schema['audit']
    type Optimization = Schema['optimization']

    expectTypeOf<Props<typeof REPORT_SCHEMA>>().toEqualTypeOf<keyof Report>()
    expectTypeOf<Props<Audit>>().toEqualTypeOf<keyof ReportAudit>()
    expectTypeOf<Props<Optimization>>().toEqualTypeOf<keyof ReportOptimization>()
    expectTypeOf<Props<Schema['timings']>>().toEqualTypeOf<keyof ReportTimings>()
    expectTypeOf<Enum<Audit['properties']['status']>>().toEqualTypeOf<AuditStatus>()
    expectTypeOf<Enum<Optimization['properties']['mode']>>().toEqualTypeOf<OptimizationMode>()
    expectTypeOf<Enum<Optimization['properties']['status']>>().toEqualTypeOf<OptimizationStatus>()
    expectTypeOf<
      Enum<Optimization['properties']['files']['items']['properties']['write']>
    >().toEqualTypeOf<WriteStatus>()
    expectTypeOf<
      Schema['outcome']['properties']['reasons']['items']['oneOf'][number]['properties']['code']['const']
    >().toEqualTypeOf<OutcomeReason['code']>()
  })
})
