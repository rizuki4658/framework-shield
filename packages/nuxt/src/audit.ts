// The audit of the final public output of a Nuxt build: the public directory
// of Nitro, at its `compiled` hook.

import { relative, sep } from 'node:path'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatTextSummary,
  runAudit,
} from '@framework-shield/core'
import type { BuildContext, ReportOutcome, ResolvedConfig } from '@framework-shield/core'
import { formatMessage, MESSAGES } from './messages.js'

export interface Logger {
  info(message: string): void
  warn(message: string): void
}

/** The parts of Nitro the audit reads. */
export interface NitroLike {
  readonly options: {
    readonly rootDir: string
    readonly noPublicDir?: boolean
    readonly output: { readonly publicDir: string }
  }
  readonly logger: Logger & {
    /**
     * A new consola instance with these options; Nitro's logger is unchanged.
     * consola reads log level names such as `'info'` and `'silent'`.
     */
    create(options: { readonly level: string | number }): Logger
  }
}

/** The message that says why the public output is not audited, or `undefined` when it is. */
export function skipMessage(config: ResolvedConfig, nitro: NitroLike): string | undefined {
  if (!config.audit) {
    return MESSAGES.skippedAuditDisabled
  }
  if (nitro.options.noPublicDir === true) {
    return MESSAGES.skippedNoPublicDir
  }
  return undefined
}

/** The message of the error that fails the build, from the report outcome. */
export function failureMessage(outcome: ReportOutcome): string {
  const reasons =
    outcome.reasons.length > 0
      ? outcome.reasons.map((reason) => reason.message)
      : [MESSAGES.failBuildWithoutReasons]
  return formatMessage(MESSAGES.buildFailed, { reasons: reasons.join(' ') })
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

/**
 * The build context of the public directory. A directory that should exist but
 * cannot be read fails the build, with the path relative to the root: Core's
 * error message contains the absolute path.
 */
async function publicOutput(nitro: NitroLike): Promise<BuildContext> {
  const dir = nitro.options.output.publicDir
  try {
    return await createBuildContext({ rootDir: dir })
  } catch (error) {
    const path = relative(nitro.options.rootDir, dir).split(sep).join('/') || '.'
    // The cause is left out on purpose: its message contains absolute paths.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      formatMessage(MESSAGES.buildFailed, {
        reasons: formatMessage(MESSAGES.publicDirUnreadable, {
          path,
          problem: errorCode(error) ?? 'missing or not a directory',
        }),
      }),
    )
  }
}

/**
 * Audits the public output of Nitro, unless it is skipped, and prints the text
 * summary through `logger`.
 *
 * @throws {Error} when the report outcome fails the build, or the public
 *   directory cannot be read.
 */
export async function auditPublicOutput(
  config: ResolvedConfig,
  nitro: NitroLike,
  logger: Logger,
): Promise<void> {
  const skipped = skipMessage(config, nitro)
  if (skipped !== undefined) {
    logger.info(skipped)
    return
  }
  const build = await publicOutput(nitro)
  const audit = await runAudit({ registry: createDefaultAnalyzerRegistry(), build, config })
  const report = createReport({ build, audit })
  logger.info(formatTextSummary(report).trimEnd())
  if (report.outcome.failBuild) {
    throw new Error(failureMessage(report.outcome))
  }
}
