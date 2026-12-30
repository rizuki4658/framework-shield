// The audit of the final public output of a Nuxt build: the public directory
// of Nitro, at its `compiled` hook.

import { relative, sep } from 'node:path'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatHtmlReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  isPathInside,
  isSamePath,
  measureReportMetrics,
  printable,
  ReportWriteError,
  runAudit,
  writeReportFile,
} from '@framework-shield/core'
import type { BuildContext, ReportOutcome, ResolvedConfig } from '@framework-shield/core'
import { formatMessage, MESSAGES } from './messages.js'
import type { TerminalMode } from './options.js'

export interface Logger {
  info(message: string): void
  warn(message: string): void
}

/** The parts of Nitro the audit reads. */
export interface NitroLike {
  readonly options: {
    readonly rootDir: string
    readonly noPublicDir?: boolean
    readonly output: { readonly dir: string; readonly publicDir: string }
    /** Directories Nitro copies into the public output, `public/` among them. */
    readonly publicAssets: readonly { readonly dir: string }[]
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

/**
 * The message of the error that fails the build: the reasons of the report
 * outcome, then failures of the module itself, such as an unwritten report.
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

/** A path for messages: relative to the root, never absolute. */
export function displayPath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/') || '.'
}

export interface ReportTarget {
  /** `'json'` (default) or `'html'`. */
  readonly kind?: 'json' | 'html'
  /** The Nuxt root directory, which messages show paths relative to. */
  readonly root: string
  /** Absolute path of the report. */
  readonly file: string
  /** The resolved source `public/` directory of Nuxt, to name it in messages. */
  readonly sourcePublicDir: string
}

/**
 * Why the report must not be written to `target.file`, or `undefined` when it
 * may: the whole Nitro output directory is deployed, and every public asset
 * directory, `public/` among them, is copied into it.
 */
export function unsafeReason(target: ReportTarget, nitro: NitroLike): string | undefined {
  const directories = [
    { option: 'nitro.output.dir', dir: nitro.options.output.dir },
    ...nitro.options.publicAssets.map(({ dir }) => ({
      option:
        isPathInside(target.sourcePublicDir, dir) && isPathInside(dir, target.sourcePublicDir)
          ? 'dir.public'
          : 'nitro.publicAssets',
      dir,
    })),
  ]
  for (const { option, dir } of directories) {
    if (isPathInside(dir, target.file)) {
      return formatMessage(MESSAGES.reportInsideDeployed, {
        path: displayPath(target.root, target.file),
        option,
        dir: displayPath(target.root, dir),
      })
    }
  }
  return undefined
}

/** Writes the JSON or HTML report, or returns why it was not written. */
async function writeReport(
  target: ReportTarget,
  nitro: NitroLike,
  content: string,
  logger: Logger,
): Promise<string | undefined> {
  const json = (target.kind ?? 'json') === 'json'
  const unsafe = unsafeReason(target, nitro)
  if (unsafe !== undefined) {
    return formatMessage(json ? MESSAGES.reportNotWritten : MESSAGES.htmlReportNotWritten, {
      reason: unsafe,
    })
  }
  const path = displayPath(target.root, target.file)
  try {
    await writeReportFile(target.file, content)
  } catch (error) {
    return formatMessage(json ? MESSAGES.reportWriteFailed : MESSAGES.htmlReportWriteFailed, {
      path,
      code: error instanceof ReportWriteError ? error.code : 'UNKNOWN',
    })
  }
  logger.info(formatMessage(MESSAGES.reportWritten, { path }))
  return undefined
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
        reasons: printable(
          formatMessage(MESSAGES.publicDirUnreadable, {
            path,
            problem: errorCode(error) ?? 'missing or not a directory',
          }),
        ),
      }),
    )
  }
}

/**
 * Audits the public output of Nitro, unless it is skipped, prints the text
 * summary through `logger`, and writes the JSON and HTML reports that are
 * requested, in that order, before the build can fail.
 *
 * @throws {Error} when the report outcome fails the build, the public
 *   directory cannot be read, or a requested report cannot be written.
 */
export async function auditPublicOutput(
  config: ResolvedConfig,
  nitro: NitroLike,
  logger: Logger,
  report?: ReportTarget,
  /** `report.brotli`: also measure Brotli sizes in the metrics. */
  brotli = false,
  /** `report.terminal`: what to print. */
  terminal: TerminalMode = 'summary',
  /** `report.html`: the HTML report, written after the JSON report. */
  html?: ReportTarget,
): Promise<void> {
  const skipped = skipMessage(config, nitro)
  if (skipped !== undefined) {
    logger.info(
      [
        skipped,
        ...(report === undefined ? [] : [MESSAGES.reportNotUpdated]),
        ...(html === undefined ? [] : [MESSAGES.htmlReportNotUpdated]),
      ].join(' '),
    )
    return
  }
  const build = await publicOutput(nitro)
  const audit = await runAudit({ registry: createDefaultAnalyzerRegistry(), build, config })
  // Brotli is slow: measured on request, or when the budgets already use it.
  // No metrics when an artifact cannot be read: the audit reports that file.
  const metrics = await measureReportMetrics(build, {
    brotli: brotli || config.budgets.compression === 'brotli',
  })
  const result = createReport({ build, audit, metrics, config })
  // Nitro's logger often writes to log files and CI: never in color.
  logger.info(
    (terminal === 'detailed' ? formatTerminalReport(result) : formatTextSummary(result)).trimEnd(),
  )
  const adapterReasons: string[] = []
  for (const [target, content] of [
    [report, () => formatJsonReport(result)],
    [html, () => formatHtmlReport(result)],
  ] as const) {
    if (target === undefined) {
      continue
    }
    // Checked when the module is set up too; a symlink may have changed since.
    if (target === html && report !== undefined && isSamePath(report.file, html.file)) {
      adapterReasons.push(
        formatMessage(MESSAGES.htmlReportNotWritten, {
          reason: formatMessage(MESSAGES.reportSamePath, {
            path: displayPath(html.root, html.file),
          }),
        }),
      )
      continue
    }
    const notWritten = await writeReport(target, nitro, content(), logger)
    if (notWritten !== undefined) {
      adapterReasons.push(notWritten)
    }
  }
  if (result.outcome.failBuild || adapterReasons.length > 0) {
    throw new Error(failureMessage(result.outcome, adapterReasons))
  }
}
