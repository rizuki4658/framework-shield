// The audit of a finished Vite build. Kept apart from the plugin so the skip
// decisions and the failure message can be tested without running Vite.

import {
  createAnalyzerRegistry,
  createBudgetAnalyzer,
  createBuildContext,
  createDevelopmentArtifactAnalyzer,
  createFrameworkFingerprintAnalyzer,
  createMetadataAnalyzer,
  createReport,
  createSourceMapAnalyzer,
  formatJsonReport,
  formatTextSummary,
  runAudit,
} from '@framework-shield/core'
import type { AnalyzerRegistry, ReportOutcome, ResolvedConfig } from '@framework-shield/core'
import { displayPath, unsafeReason, writeReportFile } from './report-file.js'
import type { Protected } from './report-file.js'

/** The analyzers of every audit, each with its default `required`. */
export function createDefaultRegistry(): AnalyzerRegistry {
  return createAnalyzerRegistry([
    createFrameworkFingerprintAnalyzer(),
    createSourceMapAnalyzer(),
    createDevelopmentArtifactAnalyzer(),
    createBudgetAnalyzer(),
    createMetadataAnalyzer(),
  ])
}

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

/** Why the output of this build is not audited, or `undefined` when it is. */
export function skipReason(state: BuildState): string | undefined {
  if (state.error !== undefined) {
    return 'the build failed, so its output is not audited and the build error is kept.'
  }
  if (state.consumer !== undefined && state.consumer !== 'client') {
    return `this is a "${state.consumer}" build; only the client output is audited.`
  }
  if (state.consumer === undefined && state.ssr !== undefined && state.ssr !== false) {
    return 'this is a server (SSR) build; only the client output is audited.'
  }
  if (!state.write) {
    return 'build.write is false, so no output was written to disk.'
  }
  if (!state.audit) {
    return 'audit is disabled in the Framework Shield options.'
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
      : ['the Framework Shield report requires the build to fail.']
    : []
  return `[framework-shield] Build failed: ${[...reasons, ...adapterReasons].join(' ')}`
}

export interface AuditLogger {
  info(message: string): void
  error(message: string): void
}

export interface ReportTarget {
  /** The Vite root, which messages show paths relative to. */
  readonly root: string
  /** Absolute path of the JSON report. */
  readonly file: string
  /** Directories the report must not be written into. */
  readonly protectedDirs: readonly Protected[]
}

/**
 * Audits the build output in `outDir`, prints the text summary, and writes
 * the JSON report when one is requested, before the build can fail.
 *
 * In watch mode, a failure is printed as an error instead of thrown: Vite
 * ends the watcher when `closeBundle` throws (and Vite 8 loses the message),
 * and a watched build has no exit code to fail. The report keeps the outcome.
 *
 * @throws {Error} outside of watch mode, when the report outcome fails the
 *   build, or the requested JSON report cannot be written.
 */
export async function auditOutput(options: {
  readonly outDir: string
  readonly config: ResolvedConfig
  readonly logger: AuditLogger
  readonly report?: ReportTarget | undefined
  /** `this.meta.watchMode` of the build. */
  readonly watchMode: boolean
}): Promise<void> {
  const build = await createBuildContext({ rootDir: options.outDir })
  const audit = await runAudit({ registry: createDefaultRegistry(), build, config: options.config })
  const report = createReport({ build, audit })
  options.logger.info(formatTextSummary(report).trimEnd())

  const adapterReasons: string[] = []
  const target = options.report
  if (target !== undefined) {
    const unsafe = unsafeReason(target.root, target.file, target.protectedDirs)
    if (unsafe === undefined) {
      try {
        await writeReportFile(target.root, target.file, formatJsonReport(report))
        options.logger.info(
          `[framework-shield] Report written to ${displayPath(target.root, target.file)}`,
        )
      } catch (error) {
        adapterReasons.push((error as Error).message)
      }
    } else {
      adapterReasons.push(`The JSON report was not written: ${unsafe}`)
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
