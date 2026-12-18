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
  formatTextSummary,
  runAudit,
} from '@framework-shield/core'
import type { AnalyzerRegistry, ReportOutcome, ResolvedConfig } from '@framework-shield/core'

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

/** The message of the error that fails the build, from the report outcome. */
export function failureMessage(outcome: ReportOutcome): string {
  const reasons = outcome.reasons.map((reason) => reason.message)
  return (
    '[framework-shield] Build failed: ' +
    (reasons.length > 0
      ? reasons.join(' ')
      : 'the Framework Shield report requires the build to fail.')
  )
}

export interface AuditLogger {
  info(message: string): void
}

/**
 * Audits the build output in `outDir` and prints the text summary.
 *
 * @throws {Error} when the report outcome fails the build.
 */
export async function auditOutput(options: {
  readonly outDir: string
  readonly config: ResolvedConfig
  readonly logger: AuditLogger
}): Promise<void> {
  const build = await createBuildContext({ rootDir: options.outDir })
  const audit = await runAudit({ registry: createDefaultRegistry(), build, config: options.config })
  const report = createReport({ build, audit })
  options.logger.info(formatTextSummary(report).trimEnd())
  if (report.outcome.failBuild) {
    throw new Error(failureMessage(report.outcome))
  }
}
