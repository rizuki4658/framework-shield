// Phase 9 STEP 4: fingerprint exposure and budget compliance, derived from the
// findings and metrics a report already has.

import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatHtmlReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  measureBundle,
  measureBundleMetrics,
  REPORT_SCHEMA,
  REPORT_SCHEMA_V1,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type {
  AnalyzerResult,
  AuditFinding,
  AuditResult,
  Finding,
  Report,
  ReportConfig,
} from '@framework-shield/core'
import { Ajv } from 'ajv'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { htmlProblems } from '../helpers/html.js'
import { memoryBuild, script } from '../helpers/memory-build.js'

const FIXTURES = fileURLToPath(new URL('../../fingerprint/fixtures/', import.meta.url))
const ajv = new Ajv({ strict: true, allErrors: true })
const validateV2 = ajv.compile(REPORT_SCHEMA)
const validateV1 = ajv.compile(REPORT_SCHEMA_V1)

const ALL_ANALYZERS = [
  'framework-fingerprint',
  'source-maps',
  'development-artifacts',
  'budgets',
  'metadata',
] as const

function finding(ruleId: string, overrides: Partial<Record<keyof Finding, unknown>> = {}): Finding {
  return {
    ruleId,
    pillar: ruleId.split('/')[0],
    severity: 'informational',
    confidence: 'high',
    message: `Message of ${ruleId}.`,
    ...overrides,
  } as Finding
}

function analyzer(
  analyzerId: string,
  status: AnalyzerResult['status'] = 'completed',
): AnalyzerResult {
  return { analyzerId, required: true, status, durationMs: 1, diagnostics: [] }
}

function audit(
  findings: readonly (Finding | AuditFinding)[],
  status: Partial<Record<(typeof ALL_ANALYZERS)[number], AnalyzerResult['status'] | 'absent'>> = {},
): AuditResult {
  return {
    status: 'passed',
    failOn: 'critical',
    analyzers: ALL_ANALYZERS.filter((id) => status[id] !== 'absent').map((id) =>
      analyzer(id, (status[id] as AnalyzerResult['status'] | undefined) ?? 'completed'),
    ),
    findings: findings.map((item) =>
      'finding' in item ? item : { analyzerId: 'test', finding: item, severity: item.severity },
    ),
    diagnostics: [],
    unknownRuleIds: [],
  }
}

const build = memoryBuild([script('assets/a.js', 'a')])

function report(result: AuditResult, config?: ReportConfig): Report {
  return createReport({ build, audit: result, ...(config === undefined ? {} : { config }) })
}

describe('fingerprint exposure: the level of each signal', () => {
  it.each([
    ['fingerprint/vue-global-flag', { confidence: 'high' }, 'high'],
    ['fingerprint/vue-global-flag', { confidence: 'medium' }, 'medium'],
    ['fingerprint/nuxt-teleport-element', { confidence: 'low' }, 'low'],
    ['hardening/source-map-policy', {}, 'high'],
    ['hardening/source-map-embedded-source', {}, 'high'],
    ['hardening/vue-development-build', {}, 'high'],
    ['hardening/vue-prod-devtools', {}, 'high'],
    [
      'hardening/metadata-license-comment',
      {
        evidence: [{ kind: 'measurement', metric: 'version-identifiers', value: 1, unit: 'count' }],
      },
      'medium',
    ],
    ['hardening/metadata-comment', {}, 'low'],
  ])('%s %j is %s', (ruleId, overrides, level) => {
    const exposure = report(audit([finding(ruleId, overrides)])).exposure

    expect(exposure?.level).toBe(level)
    expect(exposure?.signals).toEqual([expect.objectContaining({ ruleId, level, findings: 1 })])
  })

  it('counts hardening/vue-prod-devtools of the development-artifacts analyzer, without runtimeRequired', () => {
    const exposure = report(
      audit([
        {
          analyzerId: 'development-artifacts',
          finding: finding('hardening/vue-prod-devtools'),
          severity: 'medium',
        },
        {
          analyzerId: 'development-artifacts',
          finding: finding('hardening/vue-prod-devtools'),
          severity: 'medium',
        },
      ]),
    ).exposure

    expect(exposure?.level).toBe('high')
    expect(exposure?.signals).toEqual([
      { ruleId: 'hardening/vue-prod-devtools', level: 'high', findings: 2 },
    ])
  })

  it('lists hardening/vue-prod-devtools as turned off, partial, when its rule is off', () => {
    const exposure = report(
      audit([]),
      resolveConfig({ rules: { 'hardening/vue-prod-devtools': 'off' } }),
    ).exposure

    expect(exposure).toMatchObject({
      level: 'none',
      partial: true,
      signals: [],
      disabledRules: ['hardening/vue-prod-devtools'],
    })
  })

  it('does not count a license comment without a version identifier', () => {
    const exposure = report(
      audit([
        finding('hardening/metadata-license-comment', {
          evidence: [
            { kind: 'measurement', metric: 'version-identifiers', value: 0, unit: 'count' },
          ],
        }),
      ]),
    ).exposure

    expect(exposure?.level).toBe('none')
    expect(exposure?.signals).toEqual([])
  })

  it.each([
    'hardening/source-map-present',
    'hardening/source-map-local-path',
    'performance/budget-exceeded',
    'fingerprint/custom-signature',
  ])('does not count %s, which is not in the table', (ruleId) => {
    expect(report(audit([finding(ruleId)])).exposure?.signals).toEqual([])
  })
})

describe('fingerprint exposure: the result', () => {
  it('takes the strongest signal, lists every signal strongest first, and counts findings', () => {
    const exposure = report(
      audit([
        finding('hardening/metadata-comment'),
        finding('fingerprint/vue-reactive-flag', { confidence: 'medium' }),
        finding('fingerprint/vue-runtime-error-reference', { confidence: 'high' }),
        finding('fingerprint/nuxt-root-element', { confidence: 'high' }),
        finding('hardening/source-map-policy'),
        finding('hardening/source-map-policy'),
      ]),
    ).exposure

    expect(exposure).toEqual({
      level: 'high',
      partial: false,
      frameworks: [
        { framework: 'nuxt', confidence: 'high', signatures: ['nuxt-root-element'] },
        {
          framework: 'vue',
          confidence: 'high',
          signatures: ['vue-reactive-flag', 'vue-runtime-error-reference'],
        },
      ],
      signals: [
        {
          ruleId: 'fingerprint/nuxt-root-element',
          level: 'high',
          findings: 1,
          runtimeRequired: false,
        },
        {
          ruleId: 'fingerprint/vue-runtime-error-reference',
          level: 'high',
          findings: 1,
          runtimeRequired: false,
        },
        { ruleId: 'hardening/source-map-policy', level: 'high', findings: 2 },
        {
          ruleId: 'fingerprint/vue-reactive-flag',
          level: 'medium',
          findings: 1,
          runtimeRequired: true,
        },
        { ruleId: 'hardening/metadata-comment', level: 'low', findings: 1 },
      ],
      disabledRules: [],
      incompleteAnalyzers: [],
    })
  })

  it('uses the confidence of the analyzer, not a severity the configuration changed', () => {
    const value = finding('fingerprint/vue-global-flag', {
      confidence: 'low',
      severity: 'informational',
    })
    const raised = report(
      audit([
        {
          analyzerId: 'x',
          finding: value,
          severity: 'high',
          override: { source: 'config', from: 'informational', to: 'high' },
        },
      ]),
    )

    expect(raised.exposure?.level).toBe('low')
  })

  it('is none when every signal analyzer completed without a signal', () => {
    const exposure = report(audit([])).exposure

    expect(exposure).toMatchObject({ level: 'none', partial: false, signals: [], frameworks: [] })
  })

  it.each(['failed', 'skipped', 'absent'] as const)(
    'keeps a hardening signal when the fingerprint analyzer is %s: high, partial',
    (status) => {
      const exposure = report(
        audit([finding('hardening/source-map-policy')], { 'framework-fingerprint': status }),
      ).exposure

      expect(exposure).toMatchObject({
        level: 'high',
        partial: true,
        incompleteAnalyzers: ['framework-fingerprint'],
      })
      expect(exposure?.signals.map((signal) => signal.ruleId)).toEqual([
        'hardening/source-map-policy',
      ])
    },
  )

  it('keeps a metadata signal when the fingerprint analyzer failed: medium, partial', () => {
    const exposure = report(
      audit(
        [
          finding('hardening/metadata-license-comment', {
            evidence: [
              { kind: 'measurement', metric: 'version-identifiers', value: 2, unit: 'count' },
            ],
          }),
        ],
        { 'framework-fingerprint': 'failed' },
      ),
    ).exposure

    expect(exposure).toMatchObject({ level: 'medium', partial: true })
  })

  it.each(['failed', 'skipped', 'absent'] as const)(
    'is not-assessed, never none, when the fingerprint analyzer is %s and no signal was found',
    (status) => {
      const exposure = report(audit([], { 'framework-fingerprint': status })).exposure

      expect(exposure).toMatchObject({
        level: 'not-assessed',
        partial: true,
        signals: [],
        incompleteAnalyzers: ['framework-fingerprint'],
      })
    },
  )

  it('keeps a fingerprint signal when a hardening analyzer failed: its level, partial', () => {
    const exposure = report(
      audit([finding('fingerprint/vue-global-flag', { confidence: 'medium' })], {
        'source-maps': 'failed',
        'development-artifacts': 'skipped',
      }),
    ).exposure

    expect(exposure).toMatchObject({
      level: 'medium',
      partial: true,
      incompleteAnalyzers: ['development-artifacts', 'source-maps'],
    })
  })

  it('is not-assessed, never none, when every signal analyzer failed', () => {
    const status = Object.fromEntries(ALL_ANALYZERS.map((id) => [id, 'failed'])) as Record<
      (typeof ALL_ANALYZERS)[number],
      'failed'
    >

    expect(report(audit([], status)).exposure?.level).toBe('not-assessed')
  })

  it('is none, partial, when only a hardening analyzer did not complete', () => {
    expect(report(audit([], { metadata: 'failed' })).exposure).toMatchObject({
      level: 'none',
      partial: true,
      incompleteAnalyzers: ['metadata'],
    })
  })

  it('is partial, with the rules turned off and the analyzers that did not complete', () => {
    const exposure = report(
      audit([finding('fingerprint/vue-global-flag', { confidence: 'medium' })], {
        metadata: 'failed',
        'source-maps': 'skipped',
      }),
      resolveConfig({
        rules: {
          'fingerprint/vue-runtime-error-reference': 'off',
          'hardening/source-map-policy': 'off',
          'performance/budget-exceeded': 'off',
        },
      }),
    ).exposure

    expect(exposure).toMatchObject({
      level: 'medium',
      partial: true,
      disabledRules: ['fingerprint/vue-runtime-error-reference', 'hardening/source-map-policy'],
      incompleteAnalyzers: ['metadata', 'source-maps'],
    })
  })

  it('is absent without an audit', () => {
    expect(createReport({ build }).exposure).toBeUndefined()
  })
})

describe('budget compliance', () => {
  const exceeded = (metric: string, value: number, unit: 'bytes' | 'count' = 'bytes') =>
    finding('performance/budget-exceeded', {
      severity: 'medium',
      evidence: [
        { kind: 'measurement', metric, value, unit, ...(unit === 'bytes' ? { limit: 1 } : {}) },
      ],
    })
  const metrics = {
    runtime: { node: '22.0.0', zlib: '1.3', brotli: '1.1.0', gzipLevel: 9, brotliQuality: 11 },
    categories: {
      script: { artifacts: 1, raw: 5000, gzip: 2000, brotli: 1800 },
      style: { artifacts: 1, raw: 300, gzip: 200, brotli: 150 },
      html: { artifacts: 1, raw: 100, gzip: 90, brotli: 80 },
      asset: { artifacts: 0, raw: 0, gzip: 0, brotli: 0 },
      other: { artifacts: 0, raw: 0, gzip: 0, brotli: 0 },
    },
    all: { artifacts: 3, raw: 5400, gzip: 2290, brotli: 2030 },
  }
  const budgets = {
    script: { total: 1000, each: 1000 },
    style: { total: 1000 },
    html: { each: 1000 },
    all: { total: 10000 },
  }
  const assess = (result: AuditResult, compression?: 'none' | 'gzip' | 'brotli', overrides = {}) =>
    createReport({
      build,
      audit: result,
      metrics,
      config: resolveConfig({
        budgets: { ...budgets, ...(compression ? { compression } : {}) },
        ...overrides,
      }),
    }).budgets

  it.each([
    [undefined, 'gzip', 2000, 200, 2290],
    ['none', 'raw', 5000, 300, 5400],
    ['brotli', 'brotli', 1800, 150, 2030],
  ] as const)(
    'with compression %s, takes exceeded sizes from findings and the others from the metrics',
    (compression, label, script, style, all) => {
      const result = assess(
        audit([
          exceeded(`script-total-${label}`, script),
          exceeded('script-each-violations', 1, 'count'),
        ]),
        compression,
      )

      expect(result).toEqual({
        compression: compression ?? 'gzip',
        status: 'exceeded',
        limits: [
          { scope: 'script', kind: 'total', limit: 1000, status: 'exceeded', measured: script },
          { scope: 'script', kind: 'each', limit: 1000, status: 'exceeded', violations: 1 },
          { scope: 'style', kind: 'total', limit: 1000, status: 'within', measured: style },
          { scope: 'html', kind: 'each', limit: 1000, status: 'within' },
          { scope: 'all', kind: 'total', limit: 10000, status: 'within', measured: all },
        ],
      })
    },
  )

  it('is within when no limit is exceeded', () => {
    expect(assess(audit([]))?.status).toBe('within')
  })

  it.each([
    ['the budget analyzer failed', audit([], { budgets: 'failed' }), {}],
    ['the budget analyzer was skipped', audit([], { budgets: 'skipped' }), {}],
    ['the budget analyzer is not in the registry', audit([], { budgets: 'absent' }), {}],
    ['the rule is turned off', audit([]), { rules: { 'performance/budget-exceeded': 'off' } }],
  ])('is not-measured when %s', (_case, result, overrides) => {
    const value = assess(result, 'none', overrides)

    expect(value?.status).toBe('not-measured')
    expect(
      value?.limits.every((limit) => limit.status === 'not-measured' && !('measured' in limit)),
    ).toBe(true)
  })

  it('has no measured size of a total that is within when the report has no metrics', () => {
    const value = createReport({
      build,
      audit: audit([]),
      config: resolveConfig({ budgets }),
    }).budgets

    expect(value?.limits[2]).toEqual({
      scope: 'style',
      kind: 'total',
      limit: 1000,
      status: 'within',
    })
  })

  it('is absent without limits or without the configuration', () => {
    expect(
      createReport({ build, audit: audit([]), config: resolveConfig({}) }).budgets,
    ).toBeUndefined()
    expect(createReport({ build, audit: audit([]), metrics }).budgets).toBeUndefined()
  })
})

describe('exposure and budgets through the real flow', () => {
  async function real(fixture: string, config: Record<string, unknown>) {
    const value = await createBuildContext({ rootDir: `${FIXTURES}${fixture}/output` })
    const resolved = resolveConfig(config)
    const result = await runAudit({
      registry: createDefaultAnalyzerRegistry(),
      build: value,
      config: resolved,
    })
    const metrics = await measureBundleMetrics(value, { brotli: true })
    return {
      build: value,
      report: createReport({ build: value, audit: result, metrics, config: resolved }),
    }
  }

  it.each(['none', 'gzip', 'brotli'] as const)(
    'reports the same total as the budget analyzer measures, with compression %s',
    async (compression) => {
      const { build: value, report: result } = await real('nuxt-generate', {
        budgets: { compression, script: { total: 1 }, style: { total: 1000000 } },
      })
      const measured = await measureBundle(value, { compression })
      const size = (total: { raw: number; compressed?: number }) =>
        compression === 'none' ? total.raw : total.compressed

      expect(result.budgets?.limits.map((limit) => [limit.status, limit.measured])).toEqual([
        ['exceeded', size(measured.categories.script)],
        ['within', size(measured.categories.style)],
      ])
    },
  )

  it('is valid against schema version 2, deterministic, and rejected by version 1', async () => {
    const config = { budgets: { compression: 'none', script: { total: 1, each: 1000000 } } }
    const first = await real('vite-spa', config)
    const second = await real('vite-spa', config)
    const json = JSON.parse(formatJsonReport(first.report)) as Report

    expect(validateV2(json)).toBe(true)
    expect(validateV1({ ...json, schemaVersion: 1, metrics: undefined })).toBe(false)
    expect(json.exposure).toEqual(second.report.exposure)
    expect(json.budgets).toEqual(second.report.budgets)
    expect(Object.keys(json)).toEqual([
      'schemaVersion',
      'outcome',
      'build',
      'metrics',
      'audit',
      'exposure',
      'budgets',
      'diagnostics',
      'timings',
    ])
  })

  it('leaves the summary of five lines as it was', async () => {
    const { report: result } = await real('vite-spa', { budgets: { script: { total: 1 } } })

    expect(formatTextSummary(result)).not.toMatch(/Exposure|Budget/)
  })
})

describe('exposure and budgets in the terminal and HTML reports', () => {
  const FULL_NOTE =
    'No catalogued signal was found. The catalog covers documented signatures only, so this does not prove that the framework cannot be recognized.'
  const PARTIAL_NOTE =
    'No signal was found among enabled and completed rules. Some signals were not assessed because rules were disabled or analyzers did not complete.'

  it('says what none means, and never that the build is safe', () => {
    const value = report(audit([]))
    const note = FULL_NOTE

    expect(value.exposure).toMatchObject({ level: 'none', partial: false })
    expect(formatTerminalReport(value)).toContain(`Exposure: none\n  ${note}`)
    expect(formatHtmlReport(value)).toContain(`<p class="muted">${note}</p>`)
    expect(formatTerminalReport(value)).not.toContain(PARTIAL_NOTE)
    for (const text of [
      formatJsonReport(value),
      formatTerminalReport(value),
      formatHtmlReport(value),
    ]) {
      expect(text).not.toMatch(/\bsafe\b/i)
    }
  })

  it.each([
    [
      'a rule is turned off',
      audit([]),
      resolveConfig({ rules: { 'fingerprint/vue-global-flag': 'off' } }),
    ],
    ['a hardening analyzer did not complete', audit([], { metadata: 'failed' }), undefined],
  ])(
    'says that none is partial when %s, in the terminal and HTML reports',
    (_case, result, config) => {
      const value = report(result, config)
      const terminal = formatTerminalReport(value)
      const html = formatHtmlReport(value)

      // The JSON report says the same with level none and partial true.
      expect(value.exposure).toMatchObject({ level: 'none', partial: true })
      expect(terminal).toContain(`Exposure: none (partial)\n  ${PARTIAL_NOTE}`)
      expect(html).toContain(
        'Level: <strong class="label informational">none</strong> (partial)</p>',
      )
      expect(html).toContain(`<p class="muted">${PARTIAL_NOTE}</p>`)
      for (const text of [terminal, html]) {
        expect(text).not.toContain('No catalogued signal was found')
        expect(text).not.toMatch(/\bsafe\b/i)
      }
    },
  )

  it('shows no none note for a level with signals', () => {
    const value = report(audit([finding('hardening/metadata-comment')], { metadata: 'failed' }))

    expect(formatTerminalReport(value)).toContain(
      'Exposure: low (partial)\n  low  hardening/metadata-comment',
    )
    expect(formatTerminalReport(value)).not.toContain('No ')
  })

  it('says why the exposure was not assessed', () => {
    const value = report(audit([], { 'framework-fingerprint': 'failed' }))

    expect(formatTerminalReport(value)).toContain(
      'Exposure: not assessed (partial)\n  The framework fingerprint analyzer did not complete, so the exposure was not assessed.\n  Analyzers not completed: framework-fingerprint',
    )
    expect(formatHtmlReport(value)).toContain(
      'Level: <strong class="label informational">not assessed</strong> (partial)',
    )
  })

  it('shows the signals and the budget table', () => {
    const value = createReport({
      build,
      audit: audit([
        finding('fingerprint/vue-reactive-flag', { confidence: 'medium' }),
        finding('performance/budget-exceeded', {
          evidence: [
            {
              kind: 'measurement',
              metric: 'script-total-raw',
              value: 2000,
              unit: 'bytes',
              limit: 1000,
            },
          ],
        }),
      ]),
      config: resolveConfig({
        budgets: { compression: 'none', script: { total: 1000 }, html: { each: 5000 } },
      }),
    })
    const terminal = formatTerminalReport(value)
    const html = formatHtmlReport(value)

    expect(terminal).toContain(
      [
        'Exposure: medium',
        '  Frameworks: vue (medium, 1 signature)',
        '  medium  fingerprint/vue-reactive-flag  1 finding  runtime-required',
        '',
        'Budgets (raw sizes): exceeded',
        '  Budget        Status    Measured   Limit',
        '  script total  exceeded    2.0 kB  1.0 kB',
        '  html each     within           -  5.0 kB',
      ].join('\n'),
    )
    expect(htmlProblems(html)).toEqual([])
    expect(html).toContain(
      '<tr><td class="label medium">medium</td><td><code>fingerprint/vue-reactive-flag</code></td><td class="number">1</td><td>required</td></tr>',
    )
    expect(html).toContain(
      '<tr><th scope="row">script total</th><td class="high">exceeded</td><td class="number" title="2000 bytes">2.0 kB</td><td class="number" title="1000 bytes">1.0 kB</td></tr>',
    )
  })

  it('escapes the text of a report read from a file', () => {
    const value = report(audit([]))
    const hostile = {
      ...value,
      exposure: {
        ...value.exposure,
        level: 'high',
        signals: [{ ruleId: 'fingerprint/<script>\u001B[31m\n', level: 'high', findings: 1 }],
        disabledRules: ['<img src=x>\n'],
      },
    } as unknown as Report
    const terminal = formatTerminalReport(hostile)
    const html = formatHtmlReport(hostile)

    expect(terminal).toContain('fingerprint/<script>\\x1B[31m\\x0A')
    expect(terminal).toContain('Rules turned off: <img src=x>\\x0A')
    expect(htmlProblems(html)).toEqual([])
    expect(html).toContain('<code>fingerprint/&lt;script&gt;\\x1B[31m\\x0A</code>')
    expect(html).toContain('Rules turned off: &lt;img src=x&gt;\\x0A')
  })
})
