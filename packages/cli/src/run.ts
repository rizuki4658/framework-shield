// The CLI without process globals, so it can be tested with any arguments and
// streams. bin.ts connects it to the process.

import { readFileSync, statSync } from 'node:fs'
import { isSamePath } from '@framework-shield/core'
import { resolve } from 'node:path'
import { parseArgs, UsageError } from './args.js'
import { auditDirectory, reportPathProblem } from './audit.js'
import { loadConfig } from './config.js'
import { AUDIT_HELP, HELP } from './help.js'
import { formatMessage, MESSAGES } from './messages.js'

export const EXIT = { passed: 0, failed: 1, usage: 2, internal: 3 } as const

export interface Output {
  write(text: string): unknown
}

export interface Io {
  readonly stdout: Output
  readonly stderr: Output
}

export interface RunOptions {
  /** The working directory for relative paths and the configuration file. Default: `process.cwd()`. */
  readonly cwd?: string
  /** Color the detailed report, see `supportsColor`. Default: `false`. */
  readonly color?: boolean
}

/**
 * Whether the detailed report may use color: only on a terminal, and only when
 * `NO_COLOR` is not set or empty (https://no-color.org). `FORCE_COLOR` is not read.
 */
export function supportsColor(
  stream: { readonly isTTY?: boolean },
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return stream.isTTY === true && (env['NO_COLOR'] === undefined || env['NO_COLOR'] === '')
}

/** The version of the installed package, read from its package.json. */
export function packageVersion(): string {
  const text = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  return (JSON.parse(text) as { version: string }).version
}

/**
 * Absolute paths (POSIX, Windows, and file: URLs) replaced, for messages. A
 * path ends before white space, a quote or `)`, and punctuation right before
 * those or before the end of the text stays in the message.
 */
export function withoutPaths(text: string): string {
  return text
    .replace(/file:\/\/\/?[^\s'"`)]+?(?=[.,;:]?(?:[\s'"`)]|$))/g, '<path>')
    .replace(
      /(^|[\s'"`(=])(?:[A-Za-z]:)?[\\/][^\s'"`)]*[\\/][^\s'"`)]*?(?=[.,;:]?(?:[\s'"`)]|$))/g,
      '$1<path>',
    )
}

function prefixed(message: string): string {
  return `framework-shield: ${message}\n`
}

/** Turns a bad directory into a usage error before Core scans it. */
function validateDirectory(path: string, directory: string): void {
  let stats
  try {
    stats = statSync(path)
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'ENOENT') {
      throw new UsageError(formatMessage(MESSAGES.directoryNotFound, { directory }))
    }
    throw error
  }
  if (!stats.isDirectory()) {
    throw new UsageError(formatMessage(MESSAGES.directoryNotDirectory, { directory }))
  }
}

/** Runs the CLI with `argv` (without the node and script paths); returns the exit code. */
export async function run(
  argv: readonly string[],
  io: Io,
  options: RunOptions = {},
): Promise<number> {
  try {
    const args = parseArgs(argv)
    if (args.kind === 'help') {
      io.stdout.write(args.command === 'audit' ? AUDIT_HELP : HELP)
      return EXIT.passed
    }
    if (args.kind === 'version') {
      io.stdout.write(`${packageVersion()}\n`)
      return EXIT.passed
    }

    const cwd = options.cwd ?? process.cwd()
    const loaded = await loadConfig({ cwd, configPath: args.config })
    const directory = resolve(cwd, args.directory)
    validateDirectory(directory, args.directory)

    // --report-json (relative to cwd) wins over report.json of the file
    // (relative to the file); the same for --report-html and report.html.
    const report =
      args.reportJson !== undefined
        ? { path: resolve(cwd, args.reportJson), shown: args.reportJson }
        : loaded.reportJsonPath !== undefined && loaded.reportJson !== undefined
          ? { path: loaded.reportJsonPath, shown: loaded.reportJson }
          : undefined
    if (report !== undefined) {
      const problem = reportPathProblem(directory, report.path)
      if (problem !== undefined) {
        throw new UsageError(problem)
      }
    }
    // --report-html and report.html: the same rules as the JSON report.
    const html =
      args.reportHtml !== undefined
        ? { path: resolve(cwd, args.reportHtml), shown: args.reportHtml }
        : loaded.reportHtmlPath !== undefined && loaded.reportHtml !== undefined
          ? { path: loaded.reportHtmlPath, shown: loaded.reportHtml }
          : undefined
    if (html !== undefined) {
      const problem = reportPathProblem(directory, html.path, 'html')
      if (problem !== undefined) {
        throw new UsageError(problem)
      }
      if (report !== undefined && isSamePath(report.path, html.path)) {
        throw new UsageError(formatMessage(MESSAGES.reportSamePath, { path: html.shown }))
      }
    }

    const file = loaded.file ?? ''
    if (!loaded.config.audit) {
      io.stdout.write(prefixed(withoutPaths(formatMessage(MESSAGES.auditDisabled, { file }))))
      return EXIT.passed
    }
    if (loaded.config.optimize) {
      io.stderr.write(prefixed(withoutPaths(formatMessage(MESSAGES.optimizeWarning, { file }))))
    }

    const result = await auditDirectory({
      directory,
      config: loaded.config,
      brotli: loaded.reportBrotli,
      // --report-terminal wins over report.terminal of the file.
      terminal: args.reportTerminal ?? loaded.reportTerminal,
      color: options.color === true,
      ...(report === undefined ? {} : { reportJson: report.path }),
      ...(html === undefined ? {} : { reportHtml: html.path }),
    })
    io.stdout.write(result.summary)
    if (result.reportWritten === true && report !== undefined) {
      io.stdout.write(`${formatMessage(MESSAGES.reportWritten, { path: report.shown })}\n`)
    }
    if (result.htmlWritten === true && html !== undefined) {
      io.stdout.write(`${formatMessage(MESSAGES.htmlReportWritten, { path: html.shown })}\n`)
    }
    if (result.reportError !== undefined) {
      io.stderr.write(prefixed(result.reportError))
    }
    if (result.htmlError !== undefined) {
      io.stderr.write(prefixed(result.htmlError))
    }
    return result.report.outcome.failBuild ||
      result.reportError !== undefined ||
      result.htmlError !== undefined
      ? EXIT.failed
      : EXIT.passed
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(prefixed(withoutPaths(error.message)) + prefixed(MESSAGES.helpHint))
      return EXIT.usage
    }
    const { name, message } = error instanceof Error ? error : new Error(String(error))
    io.stderr.write(
      prefixed(formatMessage(MESSAGES.unexpectedError, { name, message: withoutPaths(message) })),
    )
    return EXIT.internal
  }
}
