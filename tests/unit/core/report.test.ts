import { homedir } from 'node:os'
import { createReport, formatJsonReport, formatTextSummary } from '@framework-shield/core'
import type {
  AnalyzerResult,
  AuditFinding,
  AuditResult,
  BuildContext,
  CreateReportOptions,
  Diagnostic,
  Finding,
  OptimizationResult,
  RedactedText,
  Report,
} from '@framework-shield/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'

const ROOT = '/home/ci/project/dist'

function buildAt(rootDir: string): BuildContext {
  const build = memoryBuild([script('assets/a.js', 'a'), script('index.js', 'b')])
  return { ...build, metadata: { rootDir, artifactCount: 2, totalSize: 2 } }
}

const text = (value: string) => value as RedactedText

function finding(overrides: Partial<Record<keyof Finding, unknown>> = {}): Finding {
  return {
    ruleId: 'hardening/exposed-source-map',
    pillar: 'hardening',
    severity: 'high',
    confidence: 'high',
    message: 'A source map is referenced by production JavaScript.',
    ...overrides,
  } as Finding
}

function auditFinding(value: Finding, overrides: Partial<AuditFinding> = {}): AuditFinding {
  return { analyzerId: 'source-maps', finding: value, severity: value.severity, ...overrides }
}

function analyzerResult(overrides: Partial<AnalyzerResult> = {}): AnalyzerResult {
  return {
    analyzerId: 'source-maps',
    required: true,
    status: 'completed',
    durationMs: 12.5,
    diagnostics: [],
    ...overrides,
  }
}

function auditResult(overrides: Partial<AuditResult> = {}): AuditResult {
  return {
    status: 'passed',
    failOn: 'critical',
    analyzers: [analyzerResult()],
    findings: [],
    diagnostics: [],
    unknownRuleIds: [],
    ...overrides,
  }
}

function optimizationResult(overrides: Partial<OptimizationResult> = {}): OptimizationResult {
  return {
    mode: 'dry-run',
    status: 'completed',
    optimizers: [
      { optimizerId: 'strip-spaces', status: 'completed', durationMs: 3, diagnostics: [] },
    ],
    changes: [{ optimizerId: 'strip-spaces', path: 'assets/a.js', beforeSize: 10, afterSize: 6 }],
    files: [{ path: 'assets/a.js', originalSize: 10, optimizedSize: 6, write: 'not-written' }],
    diagnostics: [],
    ...overrides,
  }
}

function report(options: Partial<CreateReportOptions> = {}): Report {
  return createReport({ build: buildAt(ROOT), ...options })
}

function reportOfFindings(findings: readonly Finding[], rootDir = ROOT): Report {
  return createReport({
    build: buildAt(rootDir),
    audit: auditResult({ findings: findings.map((f) => auditFinding(f)) }),
  })
}

function diagnostic(overrides: Partial<Diagnostic> = {}): Diagnostic {
  return { level: 'warning', code: 'test', message: text('Test diagnostic.'), ...overrides }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createReport', () => {
  describe('outcome', () => {
    it.each<[string, Partial<CreateReportOptions>]>([
      ['nothing ran', {}],
      ['the audit passed', { audit: auditResult() }],
      ['the audit was skipped', { audit: auditResult({ status: 'skipped' }) }],
      ['an optimizer failed', { optimization: optimizationResult({ status: 'partial' }) }],
      ['the optimization completed', { optimization: optimizationResult() }],
    ])('passes when %s', (_case, options) => {
      expect(report(options).outcome).toEqual({ failBuild: false, reasons: [] })
    })

    it('fails when findings reach failOn, counting them', () => {
      const audit = auditResult({
        status: 'failed',
        failOn: 'high',
        findings: [
          auditFinding(finding({ severity: 'critical' })),
          auditFinding(finding({ severity: 'high' })),
          auditFinding(finding({ severity: 'medium' })),
        ],
      })

      expect(report({ audit }).outcome).toEqual({
        failBuild: true,
        reasons: [
          {
            code: 'audit-failed',
            message: 'The audit found 2 findings at or above "high".',
            failOn: 'high',
            findings: 2,
          },
        ],
      })
    })

    it('fails when a required analyzer failed', () => {
      const audit = auditResult({
        status: 'incomplete',
        analyzers: [
          analyzerResult({ analyzerId: 'optional', required: false, status: 'failed' }),
          analyzerResult({ analyzerId: 'required', status: 'failed' }),
        ],
      })

      expect(report({ audit }).outcome.reasons).toEqual([
        {
          code: 'audit-incomplete',
          message: '1 required analyzer failed: "required". The audit cannot vouch for the build.',
          analyzerIds: ['required'],
        },
      ])
    })

    it('fails when the writer failed, listing the files that failed', () => {
      const optimization = optimizationResult({
        mode: 'apply',
        status: 'error',
        files: [
          { path: 'a.js', originalSize: 5, optimizedSize: 3, write: 'written' },
          { path: 'b.js', originalSize: 5, optimizedSize: 3, write: 'failed' },
          { path: 'c.js', originalSize: 5, optimizedSize: 3, write: 'not-written' },
        ],
      })

      expect(report({ optimization }).outcome).toEqual({
        failBuild: true,
        reasons: [
          {
            code: 'optimization-write-failed',
            message:
              'Writing optimizations failed. The build output may be partially optimized; ' +
              'see the optimization files for what was written.',
            files: ['b.js'],
          },
        ],
      })
    })

    it('lists audit reasons before optimization reasons', () => {
      const result = report({
        audit: auditResult({
          status: 'incomplete',
          analyzers: [analyzerResult({ status: 'failed' })],
        }),
        optimization: optimizationResult({ status: 'error' }),
      })

      expect(result.outcome.reasons.map((reason) => reason.code)).toEqual([
        'audit-incomplete',
        'optimization-write-failed',
      ])
    })
  })

  describe('findings', () => {
    it('sorts by effective severity, then rule id, then location', () => {
      const result = createReport({
        build: buildAt(ROOT),
        audit: auditResult({
          findings: [
            auditFinding(finding({ severity: 'low', ruleId: 'hardening/b' })),
            auditFinding(finding({ ruleId: 'hardening/b', location: { file: 'b.js', line: 2 } })),
            auditFinding(finding({ ruleId: 'hardening/b', location: { file: 'b.js', line: 1 } })),
            auditFinding(finding({ ruleId: 'hardening/a', location: { file: 'z.js' } })),
            auditFinding(finding({ severity: 'low', ruleId: 'hardening/c' }), {
              severity: 'critical',
              override: { source: 'config', from: 'low', to: 'critical' },
            }),
          ],
        }),
      })

      expect(
        result.audit?.findings.map((f) => [
          f.severity,
          f.finding.ruleId,
          f.finding.location?.file,
          f.finding.location?.line,
        ]),
      ).toEqual([
        ['critical', 'hardening/c', undefined, undefined],
        ['high', 'hardening/a', 'z.js', undefined],
        ['high', 'hardening/b', 'b.js', 1],
        ['high', 'hardening/b', 'b.js', 2],
        ['low', 'hardening/b', undefined, undefined],
      ])
    })

    it('keeps the analyzer finding apart from the configured override', () => {
      const result = report({
        audit: auditResult({
          findings: [
            auditFinding(finding({ severity: 'high', confidence: 'medium' }), {
              severity: 'low',
              override: { source: 'config', from: 'high', to: 'low' },
            }),
          ],
        }),
      })

      expect(result.audit?.findings[0]).toEqual({
        analyzerId: 'source-maps',
        finding: finding({ severity: 'high', confidence: 'medium' }),
        severity: 'low',
        override: { source: 'config', from: 'high', to: 'low' },
      })
    })

    it('drops properties that are not part of the report contract', () => {
      const result = reportOfFindings([
        finding({ internal: 'not reported', location: { file: 'a.js', extra: 1 } } as never),
      ])

      expect(result.audit?.findings[0]?.finding).toEqual(finding({ location: { file: 'a.js' } }))
    })

    it('removes measurements that are not finite numbers', () => {
      const result = reportOfFindings([
        finding({
          evidence: [
            { kind: 'measurement', metric: 'size', value: Number.NaN, unit: 'bytes' },
            { kind: 'measurement', metric: 'size', value: 1, unit: 'bytes', limit: Infinity },
            { kind: 'measurement', metric: 'size', value: 1, unit: 'bytes', limit: 2 },
          ],
        }),
      ])

      expect(result.audit?.findings[0]?.finding.evidence).toEqual([
        { kind: 'measurement', metric: 'size', value: 1, unit: 'bytes', limit: 2 },
      ])
      expect(result.diagnostics.map((d) => d.code)).toEqual([
        'evidence-removed',
        'evidence-removed',
      ])
    })
  })

  describe('paths', () => {
    function locationOf(file: string, rootDir = ROOT): string | undefined {
      return reportOfFindings([finding({ location: { file } })], rootDir).audit?.findings[0]
        ?.finding.location?.file
    }

    it.each([
      ['a POSIX relative path', 'assets/a.js', 'assets/a.js'],
      ['Windows separators', 'assets\\a.js', 'assets/a.js'],
      ['a leading ./', './assets/a.js', 'assets/a.js'],
      ['an inner ..', 'assets/x/../a.js', 'assets/a.js'],
      ['an absolute path inside the output', `${ROOT}/assets/a.js`, 'assets/a.js'],
    ])('normalizes %s', (_case, input, expected) => {
      expect(locationOf(input)).toBe(expected)
    })

    it.each([
      ['a Windows absolute path inside the output', 'C:\\Users\\me\\dist\\assets\\a.js'],
      ['a Windows path with forward slashes', 'C:/Users/me/dist/assets/a.js'],
      ['a Windows path in another case', 'c:\\users\\ME\\DIST\\assets\\a.js'],
    ])('normalizes %s', (_case, input) => {
      expect(locationOf(input, 'C:\\Users\\me\\dist')).toBe('assets/a.js')
    })

    it.each([
      ['a traversal', '../secret.js'],
      ['a traversal after normalization', 'assets/../../secret.js'],
      ['an absolute POSIX path outside the output', '/etc/passwd'],
      ['a sibling directory with the same prefix', `${ROOT}-old/a.js`],
      ['the output directory itself', ROOT],
      ['a Windows drive path', 'D:\\other\\a.js'],
      ['a UNC path', '\\\\server\\share\\a.js'],
      ['an empty path', ''],
    ])('removes %s without quoting it', (_case, input) => {
      const result = reportOfFindings([finding({ location: { file: input } })])

      expect(result.audit?.findings[0]?.finding.location).toBeUndefined()
      expect(result.diagnostics).toEqual([
        {
          level: 'warning',
          code: 'path-removed',
          message:
            'Removed a location of rule "hardening/exposed-source-map" from the report, because ' +
            'it is not relative to the build output.',
        },
      ])
    })

    it('removes invalid paths from evidence, diagnostics, and optimization entries', () => {
      const result = createReport({
        build: buildAt(ROOT),
        audit: auditResult({
          findings: [
            auditFinding(
              finding({
                evidence: [
                  { kind: 'artifact', path: '/etc/passwd' },
                  { kind: 'snippet', text: text('x'), location: { file: '../x.js' } },
                ],
              }),
            ),
          ],
          diagnostics: [diagnostic({ file: '/etc/passwd' })],
        }),
        optimization: optimizationResult({
          changes: [{ optimizerId: 'x', path: '../a.js', beforeSize: 2, afterSize: 1 }],
          files: [{ path: '../a.js', originalSize: 2, optimizedSize: 1, write: 'not-written' }],
        }),
      })

      // A snippet whose location is removed no longer quotes an artifact: removed too.
      expect(result.audit?.findings[0]?.finding.evidence).toEqual([])
      expect(result.audit?.diagnostics).toEqual([diagnostic()])
      expect(result.optimization?.changes).toEqual([])
      expect(result.optimization?.files).toEqual([])
      expect(result.diagnostics.map((d) => d.code)).toEqual([
        'path-removed',
        'path-removed',
        'evidence-removed',
        'path-removed',
        'path-removed',
        'path-removed',
      ])
      expect(formatJsonReport(result)).not.toContain('/etc/passwd')
    })

    it('masks local directories in free text', () => {
      const cwd = process.cwd()
      const home = homedir()
      const result = createReport({
        build: buildAt(`${home}/project/dist`),
        audit: auditResult({
          diagnostics: [
            diagnostic({
              message: text(
                `ENOENT: open '${home}/project/dist/assets/a.js'; cwd ${cwd}; config ${home}/.rc`,
              ),
            }),
          ],
        }),
      })

      const json = formatJsonReport(result)
      expect(result.audit?.diagnostics[0]?.message).toContain("open '<build>/assets/a.js'")
      expect(json).not.toContain(home)
      expect(json).not.toContain(cwd)
    })

    it('masks a Windows build directory in free text', () => {
      const result = createReport({
        build: buildAt('C:\\Users\\me\\dist'),
        audit: auditResult({
          diagnostics: [
            diagnostic({
              message: text('EPERM C:\\Users\\me\\dist\\a.js and C:/Users/me/dist/b.js'),
            }),
          ],
        }),
      })

      expect(result.audit?.diagnostics[0]?.message).toBe('EPERM <build>\\a.js and <build>/b.js')
    })

    it('never includes the build directory in the report', () => {
      const result = report({ audit: auditResult(), optimization: optimizationResult() })

      expect(formatJsonReport(result)).not.toContain(ROOT)
      expect(Object.keys(result.build)).toEqual(['artifactCount', 'totalSize'])
    })
  })

  describe('redaction', () => {
    const SECRET = 'sk_live_1234567890'

    it('masks the given secrets in every text field and path', () => {
      const result = createReport({
        build: buildAt(ROOT),
        secrets: [SECRET],
        audit: auditResult({
          findings: [
            auditFinding(
              finding({
                message: `Key ${SECRET} found.`,
                location: { file: `keys/${SECRET}.js` },
                evidence: [
                  {
                    kind: 'snippet',
                    text: text(`const key = "${SECRET}"`),
                    location: { file: 'assets/a.js' },
                  },
                  { kind: 'measurement', metric: SECRET, value: 1, unit: 'count' },
                  { kind: 'artifact', path: `${SECRET}.txt` },
                ],
                remediation: {
                  summary: `Rotate ${SECRET}.`,
                  safety: 'review',
                  docsUrl: `https://example.com/?k=${SECRET}`,
                },
              }),
            ),
          ],
          diagnostics: [diagnostic({ code: SECRET, message: text(SECRET), file: SECRET })],
          analyzers: [analyzerResult({ diagnostics: [diagnostic({ message: text(SECRET) })] })],
        }),
        optimization: optimizationResult({
          diagnostics: [diagnostic({ message: text(SECRET) })],
          optimizers: [
            {
              optimizerId: 'x',
              status: 'failed',
              durationMs: 1,
              diagnostics: [diagnostic({ message: text(SECRET) })],
            },
          ],
        }),
      })

      const json = formatJsonReport(result)
      expect(json).not.toContain(SECRET)
      expect(json.split('[REDACTED]').length - 1).toBe(13)
    })

    it('neutralizes control characters in text and paths', () => {
      const result = reportOfFindings([
        finding({ message: 'evil\u001b[2J', location: { file: 'a\u001b[31m.js' } }),
      ])

      expect(result.audit?.findings[0]?.finding).toMatchObject({
        message: 'evil�[2J',
        location: { file: 'a�[31m.js' },
      })
    })

    it('truncates long text', () => {
      const result = reportOfFindings([finding({ message: 'x'.repeat(5000) })])

      expect(Array.from(result.audit?.findings[0]?.finding.message ?? '')).toHaveLength(1000)
    })
  })

  describe('determinism', () => {
    it('keeps durations and the timestamp in timings only', () => {
      const result = report({
        audit: auditResult(),
        optimization: optimizationResult(),
        generatedAt: '2026-12-17T08:30:00.000Z',
      })

      expect(result.timings).toEqual({
        generatedAt: '2026-12-17T08:30:00.000Z',
        analyzers: [{ analyzerId: 'source-maps', durationMs: 12.5 }],
        optimizers: [{ optimizerId: 'strip-spaces', durationMs: 3 }],
      })
      expect(JSON.stringify({ ...result, timings: undefined })).not.toContain('durationMs')
    })

    it('produces identical reports, except timings, for identical results', () => {
      const first = report({
        audit: auditResult({ analyzers: [analyzerResult({ durationMs: 1 })] }),
        optimization: optimizationResult(),
        generatedAt: '2026-12-17T08:30:00Z',
      })
      const second = report({
        audit: auditResult({ analyzers: [analyzerResult({ durationMs: 999 })] }),
        optimization: optimizationResult(),
      })

      expect({ ...first, timings: undefined }).toEqual({ ...second, timings: undefined })
      expect(first.timings).not.toEqual(second.timings)
    })

    it('never reads the clock', () => {
      const now = vi.spyOn(Date, 'now')
      const result = report({ audit: auditResult() })

      expect(now).not.toHaveBeenCalled()
      expect(result.timings).not.toHaveProperty('generatedAt')
    })

    it.each(['2026-12-17', '17/12/2026 08:30', '2026-12-17T08:30:00', 'now'])(
      'rejects generatedAt %j',
      (generatedAt) => {
        expect(() => report({ generatedAt })).toThrow(
          'generatedAt must be an ISO 8601 date and time with a time zone',
        )
      },
    )
  })

  describe('immutability', () => {
    it('freezes the whole report', () => {
      const result = reportOfFindings([finding({ evidence: [{ kind: 'artifact', path: 'a' }] })])

      expect(Object.isFrozen(result)).toBe(true)
      expect(Object.isFrozen(result.outcome.reasons)).toBe(true)
      expect(Object.isFrozen(result.audit?.findings[0]?.finding.evidence?.[0])).toBe(true)
      expect(Object.isFrozen(result.timings.analyzers)).toBe(true)
    })

    it('does not change its inputs', () => {
      const audit = auditResult({
        findings: [
          auditFinding(finding({ severity: 'low' })),
          auditFinding(finding({ location: { file: 'assets\\a.js' } })),
        ],
      })
      const before = structuredClone(audit)

      report({ audit })

      expect(audit).toEqual(before)
      expect(Object.isFrozen(audit.findings[0])).toBe(false)
    })
  })
})

describe('formatJsonReport', () => {
  it('serializes with two-space indentation, a fixed key order, and a final newline', () => {
    const json = formatJsonReport(
      report({ audit: auditResult(), optimization: optimizationResult() }),
    )

    expect(json.endsWith('}\n')).toBe(true)
    expect(json.startsWith('{\n  "schemaVersion": 2,\n  "outcome": {')).toBe(true)
    expect(Object.keys(JSON.parse(json) as object)).toEqual([
      'schemaVersion',
      'outcome',
      'build',
      'audit',
      'exposure',
      'optimization',
      'diagnostics',
      'timings',
    ])
  })
})

describe('formatTextSummary', () => {
  it('summarizes a passing run', () => {
    const result = report({
      audit: auditResult({
        findings: [
          auditFinding(finding({ severity: 'medium' })),
          auditFinding(finding({ severity: 'low' })),
        ],
      }),
      optimization: optimizationResult(),
    })

    expect(formatTextSummary(result)).toBe(
      [
        'Framework Shield',
        'Audit: passed (fail on: critical)',
        'Findings: 2 (critical 0, high 0, medium 1, low 1, informational 0)',
        'Optimization: completed (dry run, 1 file can be optimized, 4 bytes can be saved)',
        'Result: pass',
        '',
      ].join('\n'),
    )
  })

  it('lists the reasons of a failing run', () => {
    const result = report({
      audit: auditResult({
        status: 'failed',
        failOn: 'high',
        findings: [auditFinding(finding())],
      }),
      optimization: optimizationResult({
        mode: 'apply',
        status: 'error',
        files: [
          { path: 'a.js', originalSize: 10, optimizedSize: 4, write: 'written' },
          { path: 'b.js', originalSize: 10, optimizedSize: 4, write: 'failed' },
        ],
      }),
    })

    expect(formatTextSummary(result)).toBe(
      [
        'Framework Shield',
        'Audit: failed (fail on: high)',
        'Findings: 1 (critical 0, high 1, medium 0, low 0, informational 0)',
        'Optimization: error (applied, 1 of 2 files written, 6 bytes saved)',
        'Result: fail',
        '  - The audit found 1 finding at or above "high".',
        '  - Writing optimizations failed. The build output may be partially optimized; see the ' +
          'optimization files for what was written.',
        '',
      ].join('\n'),
    )
  })

  it('says when nothing ran', () => {
    expect(formatTextSummary(report())).toBe(
      'Framework Shield\nAudit: not run\nOptimization: not run\nResult: pass\n',
    )
  })
})
