import { SEVERITIES } from '../types/classification.js'
import type { Report, ReportAudit, ReportOptimization } from './report.js'

/**
 * Serializes a report as JSON that matches `REPORT_SCHEMA`. Key order is
 * fixed by `createReport`, so identical reports serialize identically.
 */
export function formatJsonReport(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`
}

// C0 and C1 control characters and DEL, including tab and line breaks: a report
// read from a file may contain any of them, and one escape sequence is enough to
// rewrite what the terminal shows.
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g

/** Writes control characters as `\xHH`, so a report can never control the terminal. */
export function printable(text: string): string {
  return text.replace(
    CONTROL_CHARACTERS,
    (character) => `\\x${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** Applied to every value a summary line takes from the report. */
type Text = (value: string) => string

function auditLines(audit: ReportAudit | undefined, text: Text): string[] {
  if (audit === undefined) {
    return ['Audit: not run']
  }
  const counts = [...SEVERITIES]
    .reverse()
    .map(
      (severity) =>
        `${severity} ${String(audit.findings.filter((f) => f.severity === severity).length)}`,
    )
  return [
    `Audit: ${text(audit.status)} (fail on: ${text(audit.failOn)})`,
    `Findings: ${String(audit.findings.length)} (${counts.join(', ')})`,
  ]
}

function optimizationLine(optimization: ReportOptimization | undefined, text: Text): string {
  if (optimization === undefined) {
    return 'Optimization: not run'
  }
  const { files } = optimization
  const saved = (list: typeof files) =>
    list.reduce((total, file) => total + file.originalSize - file.optimizedSize, 0)
  let detail: string
  if (optimization.mode === 'dry-run') {
    detail = `dry run, ${plural(files.length, 'file')} can be optimized, ${plural(saved(files), 'byte')} can be saved`
  } else {
    const written = files.filter((file) => file.write === 'written')
    detail = `applied, ${String(written.length)} of ${plural(files.length, 'file')} written, ${plural(saved(written), 'byte')} saved`
  }
  return `Optimization: ${text(optimization.status)} (${detail})`
}

/**
 * The lines of the text summary, without line breaks between them. `text` is
 * applied to every value taken from the report, before it becomes part of a
 * line; the result line is always the line before the reasons.
 */
export function summaryLines(report: Report, text: Text): string[] {
  return [
    'Framework Shield',
    ...auditLines(report.audit, text),
    optimizationLine(report.optimization, text),
    `Result: ${report.outcome.failBuild ? 'fail' : 'pass'}`,
    ...report.outcome.reasons.map((reason) => `  - ${text(reason.message)}`),
  ]
}

/**
 * A minimal plain-text summary for terminals and logs: no colors, tables, or
 * scores. Shows only what the report already decided. Control characters in
 * the values of the report, line feeds included, are written as `\xHH`, so a
 * value can never add a line, such as a second result.
 */
export function formatTextSummary(report: Report): string {
  return `${summaryLines(report, printable).join('\n')}\n`
}
