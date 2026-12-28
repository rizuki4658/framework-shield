// The audit of a finished build directory. Kept apart from run() so the Core
// wiring, the summary and the JSON report can be tested without a process.

import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  isPathInside,
  measureReportMetrics,
  ReportWriteError,
  runAudit,
  writeReportFile,
} from '@framework-shield/core'
import type { Report, ResolvedConfig } from '@framework-shield/core'
import type { TerminalMode } from './args.js'
import { formatMessage, MESSAGES } from './messages.js'

export interface AuditDirectoryOptions {
  /** Build output directory, resolved. */
  readonly directory: string
  /** Core configuration, already validated by run(). */
  readonly config: ResolvedConfig
  /** Optional JSON report path, resolved and checked to be outside `directory`. */
  readonly reportJson?: string | undefined
  /** `report.brotli` of the configuration file: also measure Brotli sizes. */
  readonly brotli?: boolean
  /** What `summary` holds: the text summary (default) or the detailed report. */
  readonly terminal?: TerminalMode
  /** Color the detailed report. The text summary is never in color. */
  readonly color?: boolean
}

export interface AuditDirectoryResult {
  readonly report: Report
  /** The text to print: the text summary, or the detailed report. */
  readonly summary: string
  /** `true` when a JSON report was requested and written. */
  readonly reportWritten?: boolean | undefined
  /** A message to print on stderr when the JSON report could not be written. */
  readonly reportError?: string | undefined
}

/**
 * Why `--report-json` must not be used, or `undefined` when it may. Core's
 * `isPathInside` compares path segments and resolves symlinks, so neither
 * `../dist-report` nor a link into the output is accepted by a string prefix.
 */
export function reportPathProblem(directory: string, reportJson: string): string | undefined {
  return isPathInside(directory, reportJson) ? MESSAGES.reportInsideDirectory : undefined
}

/**
 * Scans `directory`, runs Core's default analyzers, and builds a report. The
 * report decides the outcome; a JSON write failure is returned separately so
 * run() can print it without changing the audit result.
 */
export async function auditDirectory(
  options: AuditDirectoryOptions,
): Promise<AuditDirectoryResult> {
  const build = await createBuildContext({ rootDir: options.directory })
  const audit = await runAudit({
    registry: createDefaultAnalyzerRegistry(),
    build,
    config: options.config,
  })
  // Brotli is slow: measured on request, or when the budgets already use it.
  // No metrics when an artifact cannot be read: the audit reports that file.
  const metrics = await measureReportMetrics(build, {
    brotli: options.brotli === true || options.config.budgets.compression === 'brotli',
  })
  const report = createReport({ build, audit, metrics })
  const summary =
    options.terminal === 'detailed'
      ? formatTerminalReport(report, { color: options.color === true })
      : formatTextSummary(report)

  const { reportJson } = options
  if (reportJson === undefined) {
    return { report, summary }
  }
  try {
    await writeReportFile(reportJson, formatJsonReport(report))
    return { report, summary, reportWritten: true }
  } catch (error) {
    // Core's error carries only the code: file system messages contain paths.
    const code = error instanceof ReportWriteError ? error.code : 'UNKNOWN'
    return { report, summary, reportError: formatMessage(MESSAGES.reportWriteFailed, { code }) }
  }
}
