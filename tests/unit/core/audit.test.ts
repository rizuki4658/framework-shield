import {
  createAnalyzerRegistry,
  createReport,
  redact,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type {
  Analyzer,
  AnalyzerContext,
  AuditResult,
  BuildContext,
  Diagnostic,
  Finding,
  FrameworkShieldConfig,
  RuleMetadata,
} from '@framework-shield/core'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

const build: BuildContext = Object.freeze({
  metadata: Object.freeze({ rootDir: '/build', artifactCount: 0, totalSize: 0 }),
  artifacts: Object.freeze([]),
  diagnostics: Object.freeze([]),
  getArtifact: () => undefined,
  readText: () => Promise.reject(new Error('no artifacts')),
  readBytes: () => Promise.reject(new Error('no artifacts')),
})

const SOURCE_MAP_RULE: RuleMetadata = {
  id: 'hardening/exposed-source-map',
  pillar: 'hardening',
  title: 'Exposed source map',
  description: 'A source map is referenced by production JavaScript.',
  defaultSeverity: 'high',
}

const VUE_RUNTIME_RULE: RuleMetadata = {
  id: 'fingerprint/vue-runtime',
  pillar: 'fingerprint',
  title: 'Vue runtime signature',
  description: 'The Vue runtime is identifiable in the bundle.',
  defaultSeverity: 'informational',
}

const sourceMapFinding: Finding = {
  ruleId: 'hardening/exposed-source-map',
  pillar: 'hardening',
  severity: 'high',
  confidence: 'medium',
  message: 'A source map is referenced by production JavaScript.',
}

const vueRuntimeFinding: Finding = {
  ruleId: 'fingerprint/vue-runtime',
  pillar: 'fingerprint',
  severity: 'informational',
  confidence: 'high',
  message: 'The Vue runtime is identifiable in the bundle.',
}

interface TestAnalyzerOptions {
  readonly required?: boolean
  readonly rules?: readonly RuleMetadata[]
  readonly findings?: readonly unknown[]
  readonly diagnostics?: readonly Diagnostic[]
  readonly analyze?: (context: AnalyzerContext) => Promise<unknown>
}

function testAnalyzer(id: string, options: TestAnalyzerOptions = {}): Analyzer {
  const analyze =
    options.analyze ??
    (() =>
      Promise.resolve({
        findings: options.findings ?? [],
        ...(options.diagnostics === undefined ? {} : { diagnostics: options.diagnostics }),
      }))
  return {
    id,
    required: options.required ?? true,
    rules: options.rules ?? [SOURCE_MAP_RULE],
    analyze: analyze as Analyzer['analyze'],
  }
}

function audit(analyzers: Analyzer[], config: FrameworkShieldConfig = {}): Promise<AuditResult> {
  return runAudit({
    registry: createAnalyzerRegistry(analyzers),
    build,
    config: resolveConfig(config),
  })
}

// The build outcome is decided only by the report.
const failsBuild = (result: AuditResult) => createReport({ build, audit: result }).outcome.failBuild

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('status', () => {
  it('passes when no finding reaches failOn', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })])

    expect(result.status).toBe('passed')
    expect(failsBuild(result)).toBe(false)
    expect(result.analyzers).toEqual([
      {
        analyzerId: 'source-maps',
        required: true,
        status: 'completed',
        durationMs: expect.any(Number) as unknown,
        diagnostics: [],
      },
    ])
  })

  it('fails when a finding reaches failOn, inclusively', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })], {
      failOn: 'high',
    })

    expect(result.status).toBe('failed')
    expect(failsBuild(result)).toBe(true)
  })

  it('only reports when failOn is never', async () => {
    const critical: Finding = { ...sourceMapFinding, severity: 'critical', confidence: 'high' }

    const result = await audit([testAnalyzer('source-maps', { findings: [critical] })], {
      failOn: 'never',
    })

    expect(result.status).toBe('passed')
    expect(result.findings).toHaveLength(1)
  })

  it('is skipped without running analyzers when audit is disabled', async () => {
    const analyze = vi.fn(() => Promise.resolve({ findings: [] }))

    const result = await audit([testAnalyzer('source-maps', { analyze })], { audit: false })

    expect(result.status).toBe('skipped')
    expect(failsBuild(result)).toBe(false)
    expect(analyze).not.toHaveBeenCalled()
    expect(result.analyzers[0]?.status).toBe('skipped')
  })
})

describe('ordering', () => {
  it('reports in registration order even when analyzers finish out of order', async () => {
    const result = await audit([
      testAnalyzer('slow', {
        rules: [SOURCE_MAP_RULE],
        analyze: async () => {
          await delay(20)
          return { findings: [sourceMapFinding] }
        },
      }),
      testAnalyzer('fast', { rules: [VUE_RUNTIME_RULE], findings: [vueRuntimeFinding] }),
    ])

    expect(result.analyzers.map((a) => a.analyzerId)).toEqual(['slow', 'fast'])
    expect(result.findings.map((f) => f.analyzerId)).toEqual(['slow', 'fast'])
  })

  it('gives every analyzer the same read-only context', async () => {
    const contexts: AnalyzerContext[] = []
    const record = (context: AnalyzerContext) => {
      contexts.push(context)
      return Promise.resolve({ findings: [] })
    }

    await audit([
      testAnalyzer('one', { analyze: record }),
      testAnalyzer('two', { rules: [VUE_RUNTIME_RULE], analyze: record }),
    ])

    expect(contexts[0]).toBe(contexts[1])
    expect(contexts[0]?.build).toBe(build)
    expect(Object.isFrozen(contexts[0])).toBe(true)
  })
})

describe('rule overrides', () => {
  it('drops findings of rules that are turned off', async () => {
    const result = await audit(
      [
        testAnalyzer('mixed', {
          rules: [SOURCE_MAP_RULE, VUE_RUNTIME_RULE],
          findings: [sourceMapFinding, vueRuntimeFinding],
        }),
      ],
      { rules: { 'fingerprint/vue-runtime': 'off' } },
    )

    expect(result.findings.map((f) => f.finding.ruleId)).toEqual(['hardening/exposed-source-map'])
  })

  it('skips an analyzer whose rules are all turned off', async () => {
    const analyze = vi.fn(() => Promise.resolve({ findings: [] }))

    const result = await audit([testAnalyzer('source-maps', { analyze })], {
      rules: { 'hardening/exposed-source-map': 'off' },
    })

    expect(analyze).not.toHaveBeenCalled()
    expect(result.analyzers[0]).toMatchObject({ status: 'skipped', durationMs: 0 })
    expect(result.status).toBe('passed')
  })

  it('applies a severity override without changing the analyzer finding', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })], {
      rules: { 'hardening/exposed-source-map': 'low' },
    })

    expect(result.findings).toEqual([
      {
        analyzerId: 'source-maps',
        finding: sourceMapFinding,
        severity: 'low',
        override: { source: 'config', from: 'high', to: 'low' },
      },
    ])
    expect(result.findings[0]?.finding).toBe(sourceMapFinding)
    expect(sourceMapFinding.severity).toBe('high')
  })

  it('keeps the original confidence when the user overrides to critical', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })], {
      rules: { 'hardening/exposed-source-map': 'critical' },
    })

    expect(result.status).toBe('failed')
    expect(result.findings[0]).toMatchObject({
      severity: 'critical',
      finding: { severity: 'high', confidence: 'medium' },
      override: { from: 'high', to: 'critical' },
    })
  })

  it('records no override when the configured severity equals the finding severity', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })], {
      rules: { 'hardening/exposed-source-map': 'high' },
    })

    expect(result.findings[0]).not.toHaveProperty('override')
    expect(result.findings[0]?.severity).toBe('high')
  })
})

describe('unknown rule ids', () => {
  it('reports configured rules that no analyzer declares as warnings', async () => {
    const result = await audit([testAnalyzer('source-maps')], {
      rules: {
        'hardening/exposed-source-maps': 'off',
        'quality/cli-only-rule': 'low',
      },
    })

    expect(result.status).toBe('passed')
    expect(result.unknownRuleIds).toEqual([
      'hardening/exposed-source-maps',
      'quality/cli-only-rule',
    ])
    expect(result.diagnostics).toEqual([
      {
        level: 'warning',
        code: 'unknown-rule',
        message:
          'Rule "hardening/exposed-source-maps" is configured but not provided by any registered analyzer. It may belong to another adapter. Did you mean "hardening/exposed-source-map"?',
      },
      {
        level: 'warning',
        code: 'unknown-rule',
        message:
          'Rule "quality/cli-only-rule" is configured but not provided by any registered analyzer. It may belong to another adapter.',
      },
    ])
  })

  it('reports unknown rules even when the audit is disabled', async () => {
    const result = await audit([testAnalyzer('source-maps')], {
      audit: false,
      rules: { 'quality/cli-only-rule': 'off' },
    })

    expect(result.unknownRuleIds).toEqual(['quality/cli-only-rule'])
  })
})

describe('analyzer failures', () => {
  it('marks the audit incomplete when a required analyzer throws, and keeps running the others', async () => {
    const result = await audit([
      testAnalyzer('broken', {
        analyze: () => Promise.reject(new Error('parser crashed\u001b[31m')),
      }),
      testAnalyzer('healthy', { rules: [VUE_RUNTIME_RULE], findings: [vueRuntimeFinding] }),
    ])

    expect(result.status).toBe('incomplete')
    expect(failsBuild(result)).toBe(true)
    expect(result.analyzers.map((a) => a.status)).toEqual(['failed', 'completed'])
    expect(result.analyzers[0]?.diagnostics).toEqual([
      {
        level: 'error',
        code: 'analyzer-failed',
        message: 'Analyzer "broken" failed: parser crashed�[31m',
      },
    ])
    expect(result.findings.map((f) => f.analyzerId)).toEqual(['healthy'])
  })

  it('takes precedence over failed findings', async () => {
    const result = await audit(
      [
        testAnalyzer('broken', { analyze: () => Promise.reject(new Error('boom')) }),
        testAnalyzer('healthy', {
          rules: [VUE_RUNTIME_RULE],
          findings: [{ ...vueRuntimeFinding, severity: 'high' }],
        }),
      ],
      { failOn: 'high' },
    )

    expect(result.status).toBe('incomplete')
  })

  it('reports an optional analyzer failure without failing the build', async () => {
    const result = await audit([
      testAnalyzer('optional', {
        required: false,
        analyze: () => Promise.reject(new Error('boom')),
      }),
    ])

    expect(result.status).toBe('passed')
    expect(failsBuild(result)).toBe(false)
    expect(result.analyzers[0]).toMatchObject({
      required: false,
      status: 'failed',
      diagnostics: [{ level: 'warning', code: 'analyzer-failed' }],
    })
  })

  it.each<[string, Analyzer['analyze'], string]>([
    [
      'a synchronous throw',
      () => {
        throw new Error('sync boom')
      },
      'Analyzer "broken" failed: sync boom',
    ],
    [
      'a thrown non-Error value',
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- testing the behavior
      () => Promise.reject(42),
      'Analyzer "broken" failed: a non-Error value was thrown',
    ],
    [
      'a malformed output',
      () => Promise.resolve(undefined as never),
      'Analyzer "broken" failed: analyze() must resolve to an object with a findings array',
    ],
  ])('handles %s', async (_case, analyze, message) => {
    const result = await audit([testAnalyzer('broken', { analyze })])

    expect(result.status).toBe('incomplete')
    expect(result.analyzers[0]?.diagnostics[0]?.message).toBe(message)
  })

  it('keeps analyzer diagnostics', async () => {
    const diagnostic: Diagnostic = {
      level: 'warning',
      code: 'parse-error',
      message: redact('Could not parse assets/app.js'),
      file: 'assets/app.js',
    }

    const result = await audit([testAnalyzer('source-maps', { diagnostics: [diagnostic] })])

    expect(result.analyzers[0]?.diagnostics).toEqual([diagnostic])
    expect(result.status).toBe('passed')
  })
})

describe('finding contract', () => {
  it.each<[string, unknown, string]>([
    [
      'an undeclared rule',
      { ...vueRuntimeFinding },
      'rule "fingerprint/vue-runtime" is not declared by the analyzer',
    ],
    [
      'critical without high confidence',
      { ...sourceMapFinding, severity: 'critical', confidence: 'medium' },
      'critical finding for rule "hardening/exposed-source-map" has medium confidence; critical requires high confidence',
    ],
    [
      'a pillar that does not match the rule',
      { ...sourceMapFinding, pillar: 'quality' },
      'pillar "quality" does not match rule "hardening/exposed-source-map"',
    ],
    [
      'an unknown severity',
      { ...sourceMapFinding, severity: 'severe' },
      'severity "severe" is not allowed for hardening rule "hardening/exposed-source-map"',
    ],
    [
      'an unknown confidence',
      { ...sourceMapFinding, confidence: 'certain' },
      'confidence "certain" is invalid',
    ],
    [
      'a missing message',
      { ...sourceMapFinding, message: undefined },
      'finding for rule "hardening/exposed-source-map" has no message',
    ],
    ['a non-object finding', null, 'a finding must be an object'],
  ])('rejects %s and fails the analyzer', async (_case, invalid, violation) => {
    const result = await audit([
      testAnalyzer('source-maps', { findings: [sourceMapFinding, invalid] }),
    ])

    expect(result.status).toBe('incomplete')
    expect(result.analyzers[0]).toMatchObject({
      status: 'failed',
      diagnostics: [
        {
          level: 'error',
          code: 'invalid-finding',
          message: `Analyzer "source-maps" reported an invalid finding: ${violation}.`,
        },
      ],
    })
    expect(result.findings.map((f) => f.finding)).toEqual([sourceMapFinding])
  })

  it('rejects critical fingerprint findings at runtime', async () => {
    const result = await audit([
      testAnalyzer('vue', {
        rules: [VUE_RUNTIME_RULE],
        findings: [{ ...vueRuntimeFinding, severity: 'critical', confidence: 'high' }],
      }),
    ])

    expect(result.analyzers[0]?.diagnostics[0]?.message).toContain(
      'severity "critical" is not allowed for fingerprint rule "fingerprint/vue-runtime"',
    )
  })
})

describe('build diagnostics and immutability', () => {
  it('includes build scan diagnostics in the audit diagnostics', async () => {
    const diagnostic: Diagnostic = {
      level: 'warning',
      code: 'symlink-skipped',
      message: redact('Skipped symbolic link "leak.txt".'),
      file: 'leak.txt',
    }

    const result = await runAudit({
      registry: createAnalyzerRegistry([]),
      build: { ...build, diagnostics: [diagnostic] },
      config: resolveConfig(),
    })

    expect(result.diagnostics).toEqual([diagnostic])
  })

  it('freezes the result', async () => {
    const result = await audit([testAnalyzer('source-maps', { findings: [sourceMapFinding] })])

    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result.findings)).toBe(true)
    expect(Object.isFrozen(result.findings[0])).toBe(true)
    expect(Object.isFrozen(result.analyzers[0])).toBe(true)
  })
})

describe('types', () => {
  it('requires high confidence for critical analyzer findings', () => {
    const allowed: Finding = { ...sourceMapFinding, severity: 'critical', confidence: 'high' }
    // @ts-expect-error -- critical requires high confidence
    const rejected: Finding = { ...sourceMapFinding, severity: 'critical', confidence: 'medium' }

    expect([allowed.severity, rejected.severity]).toEqual(['critical', 'critical'])
  })

  it('separates the analyzer finding from the effective severity', () => {
    expectTypeOf<AuditResult['findings'][number]['finding']>().toEqualTypeOf<Finding>()
    expectTypeOf<AuditResult['status']>().toEqualTypeOf<
      'passed' | 'failed' | 'incomplete' | 'skipped'
    >()
  })
})
