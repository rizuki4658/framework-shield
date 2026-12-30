// The audit of a finished Vite build. Kept apart from the plugin so the skip
// decisions and the failure message can be tested without running Vite.

import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatHtmlReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  isSamePath,
  measureReportMetrics,
  printable,
  runAudit,
} from '@framework-shield/core'
import type { ReportOutcome, ResolvedConfig } from '@framework-shield/core'
import { formatMessage, MESSAGES } from './messages.js'
import type { TerminalMode } from './options.js'
import { displayPath, unsafeReason, writeReportFile } from './report-file.js'
import type { Protected, ReportKind } from './report-file.js'

export interface BuildState {
  /** The error `closeBundle` received, when the build itself failed. */
  readonly error: unknown
  /**
   * Vite 6 and later: the consumer of the build environment. `undefined` on
   * Vite 5, which has no environments.
   */
  readonly consumer: string | undefined
  /** Vite 5: `build.ssr` of the resolved config. */
  readonly ssr: boolean | string | undefined
  /** `build.write` of the config of the build. */
  readonly write: boolean
  /** `audit` of the Framework Shield options. */
  readonly audit: boolean
}

/** The message that says why the output of this build is not audited, or `undefined` when it is. */
export function skipMessage(state: BuildState): string | undefined {
  if (state.error !== undefined) {
    return MESSAGES.skippedBuildError
  }
  if (state.consumer !== undefined && state.consumer !== 'client') {
    return formatMessage(MESSAGES.skippedServerEnvironment, { consumer: state.consumer })
  }
  if (state.consumer === undefined && state.ssr !== undefined && state.ssr !== false) {
    return MESSAGES.skippedSsr
  }
  if (!state.write) {
    return MESSAGES.skippedNoWrite
  }
  if (!state.audit) {
    return MESSAGES.skippedAuditDisabled
  }
  return undefined
}

/**
 * The message of the error that fails the build: the reasons of the report
 * outcome, then failures of the adapter itself, such as an unwritten report.
 */
export function failureMessage(
  outcome: ReportOutcome,
  adapterReasons: readonly string[] = [],
): string {
  const reasons = outcome.failBuild
    ? outcome.reasons.length > 0
      ? outcome.reasons.map((reason) => reason.message)
      : [MESSAGES.failBuildWithoutReasons]
    : []
  // Reasons can name files and directories: their control characters, line
  // feeds included, are escaped, so a name cannot add a line to the message.
  return formatMessage(MESSAGES.buildFailed, {
    reasons: [...reasons, ...adapterReasons].map(printable).join(' '),
  })
}

export interface AuditLogger {
  info(message: string): void
  error(message: string): void
}

export interface ReportTarget {
  /** `'json'` (default) or `'html'`. */
  readonly kind?: ReportKind
  /** The Vite root, which messages show paths relative to. */
  readonly root: string
  /** Absolute path of the report. */
  readonly file: string
  /** Directories the report must not be written into. */
  readonly protectedDirs: readonly Protected[]
}

/**
 * Audits the build output in `outDir`, prints the text summary, and writes
 * the JSON and HTML reports that are requested, in that order, before the
 * build can fail.
 *
 * In watch mode, a failure is printed as an error instead of thrown: Vite
 * ends the watcher when `closeBundle` throws (and Vite 8 loses the message),
 * and a watched build has no exit code to fail. The report keeps the outcome.
 *
 * @throws {Error} outside of watch mode, when the report outcome fails the
 *   build, or a requested report cannot be written.
 */
export async function auditOutput(options: {
  readonly outDir: string
  readonly config: ResolvedConfig
  readonly logger: AuditLogger
  readonly report?: ReportTarget | undefined
  /** `report.html`: the HTML report, written after the JSON report. */
  readonly html?: ReportTarget | undefined
  /** `this.meta.watchMode` of the build. */
  readonly watchMode: boolean
  /** `report.brotli`: also measure Brotli sizes in the metrics. */
  readonly brotli?: boolean
  /** `report.terminal`: what to print. Default: `'summary'`. */
  readonly terminal?: TerminalMode
}): Promise<void> {
  const build = await createBuildContext({ rootDir: options.outDir })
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
  const report = createReport({ build, audit, metrics, config: options.config })
  // Vite's logger often writes to log files and CI: never in color.
  options.logger.info(
    (options.terminal === 'detailed'
      ? formatTerminalReport(report)
      : formatTextSummary(report)
    ).trimEnd(),
  )

  const adapterReasons: string[] = []
  for (const target of [options.report, options.html]) {
    if (target === undefined) {
      continue
    }
    const kind = target.kind ?? 'json'
    // Checked before the build too; a symlink may have changed since.
    const unsafe =
      kind === 'html' &&
      options.report !== undefined &&
      isSamePath(options.report.file, target.file)
        ? formatMessage(MESSAGES.reportSamePath, { path: displayPath(target.root, target.file) })
        : unsafeReason(target.root, target.file, target.protectedDirs)
    if (unsafe === undefined) {
      try {
        const content = kind === 'json' ? formatJsonReport(report) : formatHtmlReport(report)
        await writeReportFile(target.root, target.file, content, kind)
        options.logger.info(
          formatMessage(MESSAGES.reportWritten, { path: displayPath(target.root, target.file) }),
        )
      } catch (error) {
        adapterReasons.push((error as Error).message)
      }
    } else {
      adapterReasons.push(
        formatMessage(kind === 'json' ? MESSAGES.reportNotWritten : MESSAGES.htmlReportNotWritten, {
          reason: unsafe,
        }),
      )
    }
  }

  if (report.outcome.failBuild || adapterReasons.length > 0) {
    const message = failureMessage(report.outcome, adapterReasons)
    if (options.watchMode) {
      options.logger.error(message)
      return
    }
    throw new Error(message)
  }
}
