import type { AuditFinding } from '../analysis/audit.js'
import type { BundleCategory, MetricsTotal } from '../performance/bundle.js'
import { SEVERITIES } from '../types/classification.js'
import type { Severity } from '../types/classification.js'
import type { Diagnostic, SourceLocation } from '../types/finding.js'
import { printable, summaryLines } from './format.js'
import type { ReportBudgets, ReportExposure } from './assessment.js'
import type { Report, ReportMetrics } from './report.js'

export interface TerminalReportOptions {
  /**
   * Color the severity headings and the result with ANSI escape sequences.
   * Default: `false`. The caller decides, e.g. from `isTTY` and `NO_COLOR`;
   * removing the escape sequences gives exactly the text without color.
   */
  readonly color?: boolean
}

const RESET = '\u001B[0m'
const COLORS: Readonly<Record<Severity | 'pass' | 'fail', string>> = {
  critical: '\u001B[1;31m',
  high: '\u001B[31m',
  medium: '\u001B[33m',
  low: '\u001B[36m',
  informational: '\u001B[2m',
  pass: '\u001B[32m',
  fail: '\u001B[31m',
}

export const HEADINGS: Readonly<Record<Severity, string>> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  informational: 'Informational',
}

export const CATEGORIES: readonly BundleCategory[] = ['script', 'style', 'html', 'asset', 'other']

/**
 * Bytes in SI units: below 1000 as bytes, otherwise kilobytes with one decimal,
 * rounded half up in integer arithmetic, so 1450 bytes are always `1.5 kB`.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1000) {
    return `${String(bytes)} B`
  }
  const tenths = Math.floor((bytes + 50) / 100)
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)} kB`
}

function paint(text: string, color: string, enabled: boolean): string {
  return enabled ? `${color}${text}${RESET}` : text
}

/** `file`, `file:line`, or `file:line:column`; a column without a line is left out. */
export function formatLocation(location: SourceLocation): string {
  const line = location.line === undefined ? '' : `:${String(location.line)}`
  const column =
    location.line === undefined || location.column === undefined
      ? ''
      : `:${String(location.column)}`
  return `${location.file}${line}${column}`
}

function location(finding: AuditFinding): string | undefined {
  const { location } = finding.finding
  return location === undefined ? undefined : formatLocation(location)
}

function findingLines(finding: AuditFinding): string[] {
  const where = location(finding)
  const lines = [
    `  ${printable(finding.finding.ruleId)}${where === undefined ? '' : `  ${printable(where)}`}`,
    `    ${printable(finding.finding.message)}`,
  ]
  const { remediation } = finding.finding
  if (remediation !== undefined) {
    lines.push(`    Fix: ${printable(remediation.summary)}`)
  }
  if (finding.override !== undefined) {
    lines.push(`    Severity set by config (was ${finding.override.from}).`)
  }
  return lines
}

function findingSections(report: Report, color: boolean): string[][] {
  const findings = report.audit?.findings ?? []
  return [...SEVERITIES]
    .reverse()
    .map((severity) => {
      const matching = findings.filter((finding) => finding.severity === severity)
      if (matching.length === 0) {
        return []
      }
      // The report already sorts findings by severity, rule id, and location.
      return [
        paint(`${HEADINGS[severity]} (${String(matching.length)})`, COLORS[severity], color),
        ...matching.flatMap(findingLines),
      ]
    })
    .filter((lines) => lines.length > 0)
}

/** Columns padded to their widest cell: the first `names` columns left, the others right. */
function table(rows: readonly (readonly string[])[], names = 1): string[] {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => (row[column] ?? '').length)),
  )
  return rows.map((row) =>
    `  ${row
      .map((cell, column) =>
        // Names are aligned left, numbers right.
        column < names ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
      )
      .join('  ')}`.trimEnd(),
  )
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** What `none` means, and does not: shown wherever the exposure level is. */
export const EXPOSURE_NONE_NOTE =
  'No catalogued signal was found. The catalog covers documented signatures only, so this does not prove that the framework cannot be recognized.'
/** `none` of a partial assessment: rules were off or analyzers did not complete. */
export const EXPOSURE_NONE_PARTIAL_NOTE =
  'No signal was found among enabled and completed rules. Some signals were not assessed because rules were disabled or analyzers did not complete.'
export const EXPOSURE_NOT_ASSESSED_NOTE =
  'The framework fingerprint analyzer did not complete, so the exposure was not assessed.'

/** The note of an exposure level, for the terminal and HTML reports alike. */
export function exposureNote(exposure: ReportExposure): string | undefined {
  if (exposure.level === 'none') {
    return exposure.partial ? EXPOSURE_NONE_PARTIAL_NOTE : EXPOSURE_NONE_NOTE
  }
  return exposure.level === 'not-assessed' ? EXPOSURE_NOT_ASSESSED_NOTE : undefined
}

function exposureSection(exposure: ReportExposure): string[] {
  const level = exposure.level === 'not-assessed' ? 'not assessed' : exposure.level
  const lines = [`Exposure: ${level}${exposure.partial ? ' (partial)' : ''}`]
  const note = exposureNote(exposure)
  if (note !== undefined) {
    lines.push(`  ${note}`)
  }
  if (exposure.frameworks.length > 0) {
    lines.push(
      `  Frameworks: ${exposure.frameworks
        .map(
          (framework) =>
            `${framework.framework} (${framework.confidence}, ${plural(framework.signatures.length, 'signature')})`,
        )
        .join(', ')}`,
    )
  }
  if (exposure.signals.length > 0) {
    lines.push(
      ...table(
        exposure.signals.map((signal) => [
          signal.level,
          signal.ruleId,
          plural(signal.findings, 'finding'),
          signal.runtimeRequired === true ? 'runtime-required' : '',
        ]),
        4,
      ),
    )
  }
  if (exposure.disabledRules.length > 0) {
    lines.push(`  Rules turned off: ${exposure.disabledRules.join(', ')}`)
  }
  if (exposure.incompleteAnalyzers.length > 0) {
    lines.push(`  Analyzers not completed: ${exposure.incompleteAnalyzers.join(', ')}`)
  }
  return lines.map(printable)
}

function budgetsSection(budgets: ReportBudgets): string[] {
  const sizes = budgets.compression === 'none' ? 'raw' : budgets.compression
  const status = (value: string) => (value === 'not-measured' ? 'not measured' : value)
  return [
    `Budgets (${sizes} sizes): ${status(budgets.status)}`,
    ...table(
      [
        ['Budget', 'Status', 'Measured', 'Limit'],
        ...budgets.limits.map((limit) => [
          `${limit.scope} ${limit.kind}`,
          status(limit.status),
          limit.measured !== undefined
            ? formatSize(limit.measured)
            : limit.violations !== undefined
              ? plural(limit.violations, 'file')
              : '-',
          formatSize(limit.limit),
        ]),
      ],
      2,
    ),
  ].map(printable)
}

function bundleSection(metrics: ReportMetrics): string[] {
  const brotli = metrics.runtime.brotliQuality !== undefined
  const heading = `Bundle without source maps (gzip level ${String(metrics.runtime.gzipLevel)}, ${
    brotli ? `Brotli quality ${String(metrics.runtime.brotliQuality)}` : 'Brotli not measured'
  })`
  const row = (name: string, total: MetricsTotal): string[] => [
    name,
    String(total.artifacts),
    formatSize(total.raw),
    formatSize(total.gzip),
    ...(brotli && total.brotli !== undefined ? [formatSize(total.brotli)] : []),
  ]
  // Numbers and fixed names only, made printable all the same.
  return [
    heading,
    ...table([
      ['Category', 'Files', 'Raw', 'Gzip', ...(brotli ? ['Brotli'] : [])],
      ...CATEGORIES.map((category) => row(category, metrics.categories[category])),
      row('all', metrics.all),
    ]),
  ].map(printable)
}

function diagnosticLines(diagnostic: Diagnostic, source: string): string[] {
  const parts = [diagnostic.level, diagnostic.code]
  if (diagnostic.file !== undefined) {
    parts.push(diagnostic.file)
  }
  parts.push(`(${source})`)
  return [`  ${printable(parts.join('  '))}`, `    ${printable(diagnostic.message)}`]
}

function diagnosticsSection(report: Report): string[] {
  const { audit, optimization } = report
  const lines = [
    ...report.diagnostics.flatMap((diagnostic) => diagnosticLines(diagnostic, 'report')),
    ...(audit?.diagnostics ?? []).flatMap((diagnostic) => diagnosticLines(diagnostic, 'audit')),
    ...(audit?.analyzers ?? []).flatMap((analyzer) =>
      analyzer.diagnostics.flatMap((diagnostic) =>
        diagnosticLines(diagnostic, `analyzer ${analyzer.analyzerId}`),
      ),
    ),
    ...(optimization?.diagnostics ?? []).flatMap((diagnostic) =>
      diagnosticLines(diagnostic, 'optimization'),
    ),
    ...(optimization?.optimizers ?? []).flatMap((optimizer) =>
      optimizer.diagnostics.flatMap((diagnostic) =>
        diagnosticLines(diagnostic, `optimizer ${optimizer.optimizerId}`),
      ),
    ),
  ]
  // Two lines per diagnostic.
  return lines.length === 0 ? [] : [`Diagnostics (${String(lines.length / 2)})`, ...lines]
}

/**
 * The detailed terminal report: the text summary of `formatTextSummary`, then
 * every finding grouped by severity (critical first), the bundle metrics when
 * the report has them, and every diagnostic.
 *
 * Reads only the report: it compresses nothing and reads no file. Control
 * characters in any text of the report, line feeds included, are written as
 * `\xHH`, so report text can neither add lines nor send escape sequences. The
 * summary is exactly `formatTextSummary(report)`, apart from the color.
 */
export function formatTerminalReport(report: Report, options: TerminalReportOptions = {}): string {
  const color = options.color === true
  // Each value is made printable before it becomes part of a line, so a line
  // feed in a reason cannot add a line, such as a second result, to the summary.
  const summary = summaryLines(report, printable)
  const result = report.outcome.failBuild ? 'fail' : 'pass'
  summary[summary.length - report.outcome.reasons.length - 1] =
    `Result: ${paint(result, COLORS[result], color)}`
  const sections = [
    ...findingSections(report, color),
    ...(report.exposure === undefined ? [] : [exposureSection(report.exposure)]),
    ...(report.budgets === undefined ? [] : [budgetsSection(report.budgets)]),
    ...(report.metrics === undefined ? [] : [bundleSection(report.metrics)]),
    diagnosticsSection(report),
  ].filter((lines) => lines.length > 0)
  // Report text is made printable where it is inserted, before any color.
  return `${[summary, ...sections].map((lines) => lines.join('\n')).join('\n\n')}\n`
}
