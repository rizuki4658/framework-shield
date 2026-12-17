import { SEVERITIES } from '../types/classification.js'
import type { Report, ReportAudit, ReportOptimization } from './report.js'

/**
 * Serializes a report as JSON that matches `REPORT_SCHEMA`. Key order is
 * fixed by `createReport`, so identical reports serialize identically.
 */
export function formatJsonReport(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

function auditLines(audit: ReportAudit | undefined): string[] {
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
    `Audit: ${audit.status} (fail on: ${audit.failOn})`,
    `Findings: ${String(audit.findings.length)} (${counts.join(', ')})`,
  ]
}

function optimizationLine(optimization: ReportOptimization | undefined): string {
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
  return `Optimization: ${optimization.status} (${detail})`
}

/**
 * A minimal plain-text summary for terminals and logs: no colors, tables, or
 * scores. Shows only what the report already decided.
 */
export function formatTextSummary(report: Report): string {
  const lines = [
    'Framework Shield',
    ...auditLines(report.audit),
    optimizationLine(report.optimization),
    `Result: ${report.outcome.failBuild ? 'fail' : 'pass'}`,
    ...report.outcome.reasons.map((reason) => `  - ${reason.message}`),
  ]
  return `${lines.join('\n')}\n`
}
