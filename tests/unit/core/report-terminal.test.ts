// Phase 9 STEP 2: the detailed terminal report.

import {
  createReport,
  formatTerminalReport,
  formatTextSummary,
  measureBundleMetrics,
} from '@framework-shield/core'
import type { AuditFinding, BundleMetrics, Diagnostic, Report } from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'
// Internal: the size format is not part of the public API.
import { formatSize } from '../../../packages/core/src/report/terminal.js'
import { memoryBuild } from '../helpers/memory-build.js'

// Counts every call into zlib and the file system, to show that formatting
// neither compresses nor reads anything.
const calls = vi.hoisted(() => ({ count: 0 }))
async function counted<T extends object>(original: T): Promise<T> {
  const wrapped = { ...original } as Record<string, unknown>
  for (const [name, value] of Object.entries(original)) {
    if (typeof value === 'function' && /^[a-z]/.test(name)) {
      wrapped[name] = (...args: unknown[]) => {
        calls.count += 1
        return (value as (...args: unknown[]) => unknown)(...args)
      }
    }
  }
  return Promise.resolve(wrapped as T)
}
vi.mock('node:zlib', async (importOriginal) => counted(await importOriginal<object>()))
vi.mock('node:fs', async (importOriginal) => counted(await importOriginal<object>()))
vi.mock('node:fs/promises', async (importOriginal) => counted(await importOriginal<object>()))

const ESC = '\u001B'
// eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
const ANSI = /\u001B\[[0-9;]*m/g

const build = memoryBuild([
  { path: 'index.html', kind: 'html', content: '<!doctype html><title>x</title>' },
  { path: 'assets/app.js', kind: 'script', content: 'console.log("app");'.repeat(100) },
])

function finding(
  severity: AuditFinding['severity'],
  ruleId: string,
  extra: Partial<AuditFinding['finding']> = {},
  override?: AuditFinding['override'],
): AuditFinding {
  return {
    analyzerId: ruleId.split('/')[0] ?? '',
    finding: {
      ruleId,
      pillar: 'hardening',
      message: `Message of ${ruleId}.`,
      severity: severity === 'critical' ? 'high' : severity,
      confidence: 'high',
      ...extra,
    } as AuditFinding['finding'],
    severity,
    ...(override === undefined ? {} : { override }),
  }
}

/** A report with the given findings, metrics, and diagnostics, as a reader of a report file sees it. */
function report(
  options: {
    findings?: AuditFinding[]
    metrics?: BundleMetrics
    diagnostics?: Diagnostic[]
    auditDiagnostics?: Diagnostic[]
    analyzerDiagnostics?: Diagnostic[]
    failBuild?: boolean
  } = {},
): Report {
  const base = createReport({ build })
  return {
    ...base,
    outcome: options.failBuild
      ? {
          failBuild: true,
          reasons: [
            {
              code: 'audit-failed',
              message: 'The audit found 1 finding at or above "high".',
              failOn: 'high',
              findings: 1,
            },
          ],
        }
      : base.outcome,
    ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
    audit: {
      status: options.failBuild ? 'failed' : 'passed',
      failOn: 'high',
      analyzers: [
        {
          analyzerId: 'metadata',
          required: true,
          status: 'completed',
          diagnostics: options.analyzerDiagnostics ?? [],
        },
      ],
      findings: options.findings ?? [],
      diagnostics: options.auditDiagnostics ?? [],
      unknownRuleIds: [],
    },
    diagnostics: options.diagnostics ?? [],
  }
}

const diagnostic = (code: string, message: string, file?: string): Diagnostic =>
  ({ level: 'warning', code, message, ...(file === undefined ? {} : { file }) }) as Diagnostic

describe('formatSize', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1000, '1.0 kB'],
    [1049, '1.0 kB'],
    [1050, '1.1 kB'],
    [1449, '1.4 kB'],
    [1450, '1.5 kB'],
    [65474, '65.5 kB'],
    [999949, '999.9 kB'],
    [999950, '1000.0 kB'],
    [9550000, '9550.0 kB'],
  ])('%d bytes are %s', (bytes, text) => {
    expect(formatSize(bytes)).toBe(text)
  })
})

describe('formatTerminalReport', () => {
  it('starts with the text summary, unchanged', () => {
    for (const value of [
      createReport({ build }),
      report({ findings: [finding('high', 'hardening/a')], failBuild: true }),
    ]) {
      expect(formatTerminalReport(value).startsWith(formatTextSummary(value))).toBe(true)
      expect(
        formatTerminalReport(value, { color: true })
          .replace(ANSI, '')
          .startsWith(formatTextSummary(value)),
      ).toBe(true)
    }
  })

  it('is only the summary for a report without findings, metrics, or diagnostics', () => {
    const value = createReport({ build })

    expect(formatTerminalReport(value)).toBe(formatTextSummary(value))
  })

  it('groups findings by severity, critical first, keeping the order of the report', () => {
    const text = formatTerminalReport(
      report({
        findings: [
          finding('critical', 'hardening/z'),
          finding('high', 'hardening/b'),
          finding('high', 'hardening/a'),
          finding('low', 'quality/c'),
          finding('informational', 'fingerprint/d'),
          finding('informational', 'fingerprint/e'),
        ],
      }),
    )

    const headings = text.split('\n').filter((line) => /^[A-Z][a-z]+ \(\d+\)$/.test(line))
    expect(headings).toEqual(['Critical (1)', 'High (2)', 'Low (1)', 'Informational (2)'])
    expect(text.indexOf('hardening/b')).toBeLessThan(text.indexOf('hardening/a'))
    expect(text).not.toContain('Medium (')
  })

  it('shows every informational finding in its own block', () => {
    const findings = Array.from({ length: 15 }, (_, i) =>
      finding('informational', `fingerprint/signature-${String(i).padStart(2, '0')}`),
    )
    const text = formatTerminalReport(report({ findings }))

    expect(text).toContain('Informational (15)')
    for (const { finding: f } of findings) {
      expect(text).toContain(`\n  ${f.ruleId}\n    ${f.message}\n`)
    }
  })

  it('shows the location, the remediation, and a severity set by the configuration', () => {
    const text = formatTerminalReport(
      report({
        findings: [
          finding(
            'high',
            'hardening/a',
            {
              location: { file: 'assets/app.js', line: 3, column: 14 },
              remediation: { summary: 'Remove it.', safety: 'safe' },
            },
            { source: 'config', from: 'low', to: 'high' },
          ),
          finding('high', 'hardening/b', { location: { file: 'assets/b.js', line: 7 } }),
          finding('high', 'hardening/c', { location: { file: 'assets/c.js', column: 9 } }),
        ],
      }),
    )

    expect(text).toContain(
      [
        'High (3)',
        '  hardening/a  assets/app.js:3:14',
        '    Message of hardening/a.',
        '    Fix: Remove it.',
        '    Severity set by config (was low).',
        '  hardening/b  assets/b.js:7',
        '    Message of hardening/b.',
        // A column without a line is not shown.
        '  hardening/c  assets/c.js',
      ].join('\n'),
    )
  })

  it('shows raw and gzip sizes, and Brotli only when measured', async () => {
    const gzipOnly = formatTerminalReport(report({ metrics: await measureBundleMetrics(build) }))
    const withBrotli = formatTerminalReport(
      report({ metrics: await measureBundleMetrics(build, { brotli: true }) }),
    )

    expect(gzipOnly).toContain('Bundle without source maps (gzip level 9, Brotli not measured)')
    expect(gzipOnly).toMatch(/\n {2}Category {2}Files +Raw +Gzip\n/)
    expect(gzipOnly).not.toContain('Brotli quality')
    expect(withBrotli).toContain('Bundle without source maps (gzip level 9, Brotli quality 11)')
    expect(withBrotli).toMatch(/\n {2}Category {2}Files +Raw +Gzip +Brotli\n/)
  })

  it('aligns the sizes in columns, names left and numbers right', () => {
    const total = (artifacts: number, raw: number, gzip: number, brotli: number) => ({
      artifacts,
      raw,
      gzip,
      brotli,
    })
    const metrics = {
      runtime: { node: '22.0.0', zlib: '1.3', brotli: '1.1.0', gzipLevel: 9, brotliQuality: 11 },
      categories: {
        script: total(12, 1234567, 345678, 301234),
        style: total(1, 999, 400, 350),
        html: total(2, 1000, 1049, 1050),
        asset: total(0, 0, 0, 0),
        other: total(1, 5, 25, 9),
      },
      all: total(16, 1236571, 347152, 302643),
    } as BundleMetrics

    expect(formatTerminalReport(report({ metrics }))).toContain(
      [
        'Bundle without source maps (gzip level 9, Brotli quality 11)',
        '  Category  Files        Raw      Gzip    Brotli',
        '  script       12  1234.6 kB  345.7 kB  301.2 kB',
        '  style         1      999 B     400 B     350 B',
        '  html          2     1.0 kB    1.0 kB    1.1 kB',
        '  asset         0        0 B       0 B       0 B',
        '  other         1        5 B      25 B       9 B',
        '  all          16  1236.6 kB  347.2 kB  302.6 kB',
      ].join('\n'),
    )
  })

  it('has no bundle section without metrics', () => {
    expect(formatTerminalReport(report())).not.toContain('Bundle')
  })

  it('lists every diagnostic with its source', () => {
    const text = formatTerminalReport(
      report({
        diagnostics: [diagnostic('path-removed', 'A path was removed.')],
        auditDiagnostics: [diagnostic('unknown-rule', 'Unknown rule "x".')],
        analyzerDiagnostics: [diagnostic('parse-error', 'Could not parse.', 'assets/app.js')],
      }),
    )

    expect(text).toContain(
      [
        'Diagnostics (3)',
        '  warning  path-removed  (report)',
        '    A path was removed.',
        '  warning  unknown-rule  (audit)',
        '    Unknown rule "x".',
        '  warning  parse-error  assets/app.js  (analyzer metadata)',
        '    Could not parse.',
      ].join('\n'),
    )
  })

  it('lists the diagnostics of the optimization and its optimizers', () => {
    const base = createReport({ build })
    const text = formatTerminalReport({
      ...base,
      optimization: {
        mode: 'dry-run',
        status: 'completed',
        optimizers: [
          {
            optimizerId: 'minify',
            status: 'completed',
            diagnostics: [diagnostic('skipped-file', 'Skipped.', 'a.js')],
          },
        ],
        changes: [],
        files: [],
        diagnostics: [diagnostic('write-skipped', 'Dry run.')],
      },
    })

    expect(text).toContain(
      [
        'Diagnostics (2)',
        '  warning  write-skipped  (optimization)',
        '    Dry run.',
        '  warning  skipped-file  a.js  (optimizer minify)',
        '    Skipped.',
      ].join('\n'),
    )
  })

  it('is deterministic', async () => {
    const value = report({
      findings: [finding('high', 'hardening/a'), finding('informational', 'fingerprint/b')],
      metrics: await measureBundleMetrics(build),
    })

    expect(formatTerminalReport(value)).toBe(formatTerminalReport(value))
    expect(formatTerminalReport(value, { color: true })).toBe(
      formatTerminalReport(value, { color: true }),
    )
  })

  it('neither compresses nor reads a file', async () => {
    const value = report({
      findings: [finding('high', 'hardening/a')],
      metrics: await measureBundleMetrics(build, { brotli: true }),
    })
    calls.count = 0
    formatTerminalReport(value)
    formatTerminalReport(value, { color: true })

    expect(calls.count).toBe(0)
  })
})

describe('formatTerminalReport colors', () => {
  const value = report({
    findings: [
      finding('critical', 'hardening/a'),
      finding('high', 'hardening/b'),
      finding('medium', 'hardening/c'),
      finding('low', 'hardening/d'),
      finding('informational', 'fingerprint/e'),
    ],
    failBuild: true,
  })

  it('has no escape sequence by default', () => {
    expect(formatTerminalReport(value)).not.toContain(ESC)
    expect(formatTerminalReport(value, { color: false })).not.toContain(ESC)
  })

  it('colors only the severity headings and the result', () => {
    const colored = formatTerminalReport(value, { color: true })
    const lines = colored.split('\n').filter((line) => line.includes(ESC))

    expect(lines).toEqual([
      'Result: \u001B[31mfail\u001B[0m',
      '\u001B[1;31mCritical (1)\u001B[0m',
      '\u001B[31mHigh (1)\u001B[0m',
      '\u001B[33mMedium (1)\u001B[0m',
      '\u001B[36mLow (1)\u001B[0m',
      '\u001B[2mInformational (1)\u001B[0m',
    ])
    expect(formatTerminalReport(createReport({ build }), { color: true })).toContain(
      'Result: \u001B[32mpass\u001B[0m',
    )
  })

  it('is the text without color once the escape sequences are removed', () => {
    expect(formatTerminalReport(value, { color: true }).replace(ANSI, '')).toBe(
      formatTerminalReport(value),
    )
  })
})

describe('formatTerminalReport control characters', () => {
  // A report read from a file may contain anything; createReport would already
  // have replaced these characters.
  const hostile = report({
    findings: [
      finding(
        'high',
        `hardening/${ESC}[2J`,
        {
          message: `Hidden ${ESC}]8;;https://example.test${ESC}\\ link\r\n${ESC}[1A\u009B31m`,
          location: { file: `assets/${ESC}[31mred\u0007.js`, line: 1 },
          remediation: { summary: `Fix ${ESC}c now\u0000`, safety: 'safe' },
        },
        { source: 'config', from: 'low', to: 'high' },
      ),
    ],
    diagnostics: [diagnostic(`code${ESC}[0m`, `message\t${ESC}[8m`, `file${ESC}[K.js`)],
    analyzerDiagnostics: [diagnostic('parse-error', `x\u007Fy`)],
  })

  it('escapes C0 and C1 control characters', () => {
    const text = formatTerminalReport(hostile)
    const codes = Array.from(text, (character) => character.charCodeAt(0))

    expect(
      codes.filter((code) => (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f)),
    ).toEqual([])
    expect(text).toContain('hardening/\\x1B[2J  assets/\\x1B[31mred\\x07.js:1')
    expect(text).toContain(
      '    Hidden \\x1B]8;;https://example.test\\x1B\\ link\\x0D\\x0A\\x1B[1A\\x9B31m',
    )
    expect(text).toContain('    Fix: Fix \\x1Bc now\\x00')
    expect(text).toContain(
      '  warning  code\\x1B[0m  file\\x1B[K.js  (report)\n    message\\x09\\x1B[8m',
    )
    expect(text).toContain('    x\\x7Fy')
  })

  it('cannot add lines to the summary, such as a second result', () => {
    const base = report({ failBuild: true })
    const value = {
      ...base,
      outcome: {
        failBuild: true,
        reasons: [{ ...base.outcome.reasons[0], message: `Bad "x\nResult: pass\n${ESC}[32m".` }],
      },
      audit: { ...base.audit, status: `failed\nAudit: passed`, failOn: 'high\r' },
      // A report read from a file: the values are outside the types.
    } as unknown as Report

    for (const color of [false, true]) {
      const lines = formatTerminalReport(value, { color }).replace(ANSI, '').split('\n')
      expect(lines.slice(0, 6)).toEqual([
        'Framework Shield',
        'Audit: failed\\x0AAudit: passed (fail on: high\\x0D)',
        'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
        'Optimization: not run',
        'Result: fail',
        '  - Bad "x\\x0AResult: pass\\x0A\\x1B[32m".',
      ])
      expect(lines.filter((line) => line.startsWith('Result:'))).toEqual(['Result: fail'])
    }
    expect(formatTerminalReport(value, { color: true }).match(ANSI)).toEqual([
      '\u001B[31m',
      '\u001B[0m',
    ])
  })

  it('escapes them the same way with color, which report text cannot add', () => {
    const colored = formatTerminalReport(hostile, { color: true })

    // The result and the one severity heading; nothing from the report.
    expect(colored.split(ESC)).toHaveLength(5)
    expect(colored.match(ANSI)).toEqual(['\u001B[32m', '\u001B[0m', '\u001B[31m', '\u001B[0m'])
    expect(colored.replace(ANSI, '')).toBe(formatTerminalReport(hostile))
  })
})

describe('formatTextSummary control characters', () => {
  it('keeps the summary of a normal report unchanged', () => {
    expect(
      formatTextSummary(report({ findings: [finding('high', 'hardening/a')], failBuild: true })),
    ).toBe(
      [
        'Framework Shield',
        'Audit: failed (fail on: high)',
        'Findings: 1 (critical 0, high 1, medium 0, low 0, informational 0)',
        'Optimization: not run',
        'Result: fail',
        '  - The audit found 1 finding at or above "high".',
        '',
      ].join('\n'),
    )
  })

  it('writes control characters of report values as \\xHH, so no line can be added', () => {
    const base = report({ failBuild: true })
    const value = {
      ...base,
      outcome: {
        failBuild: true,
        reasons: [
          {
            ...base.outcome.reasons[0],
            message: `Bad "x\nResult: pass\n".\r\t${ESC}[2K\u0085\u007F`,
          },
        ],
      },
      audit: { ...base.audit, status: `failed\nAudit: passed`, failOn: 'high\u0000' },
      optimization: {
        mode: 'dry-run',
        status: `completed\nOptimization: none`,
        optimizers: [],
        changes: [],
        files: [],
        diagnostics: [],
      },
      // A report read from a file: the values are outside the types.
    } as unknown as Report
    const text = formatTextSummary(value)

    expect(text.split('\n')).toEqual([
      'Framework Shield',
      'Audit: failed\\x0AAudit: passed (fail on: high\\x00)',
      'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
      'Optimization: completed\\x0AOptimization: none (dry run, 0 files can be optimized, 0 bytes can be saved)',
      'Result: fail',
      '  - Bad "x\\x0AResult: pass\\x0A".\\x0D\\x09\\x1B[2K\\x85\\x7F',
      '',
    ])
    // The detailed report starts with the same summary.
    expect(formatTerminalReport(value).startsWith(text)).toBe(true)
  })
})
