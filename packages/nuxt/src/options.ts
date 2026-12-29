// Separates the adapter-only `report` option from the Framework Shield
// configuration, which Core validates and which rejects unknown options. The
// messages are the same as the Vite plugin's.

import { ConfigValidationError, validateConfig } from '@framework-shield/core'
import type { ConfigIssue, ResolvedConfig } from '@framework-shield/core'
import { formatMessage, MESSAGES } from './messages.js'

/** Adapter-only options of the JSON report. */
export interface ReportOptions {
  /** Path of the JSON report, relative to the Nuxt root directory. Opt-in. */
  readonly json?: string
  /**
   * Also measure Brotli sizes in the report metrics (slow). Default: `false`;
   * always on when `budgets.compression` is `'brotli'`.
   */
  readonly brotli?: boolean
  /**
   * Path of the HTML report, relative to the Nuxt root directory. Opt-in. A self-contained
   * page without scripts; it must not be the same file as `json`.
   */
  readonly html?: string
  /**
   * What the audit prints: `'summary'`, the text summary (default), or
   * `'detailed'`, the summary followed by every finding, the bundle metrics,
   * and the diagnostics. Never in color.
   */
  readonly terminal?: TerminalMode
}

/** The values of `report.terminal`. */
export type TerminalMode = 'summary' | 'detailed'

const REPORT_KEYS: readonly string[] = ['json', 'brotli', 'terminal', 'html']

export interface ModuleOptions {
  readonly config: ResolvedConfig
  /** The validated `report.json`, when set. */
  readonly reportJson: string | undefined
  /** The validated `report.brotli`: `false` when not set. */
  readonly reportBrotli: boolean
  /** The validated `report.terminal`: `'summary'` when not set. */
  readonly reportTerminal: TerminalMode
  /** The validated `report.html`, when set. */
  readonly reportHtml: string | undefined
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function describe(value: unknown): string {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return Array.isArray(value) ? 'an array' : `a value of type ${typeof value}`
}

function readBrotli(report: Record<string, unknown>, issues: ConfigIssue[]): boolean {
  const brotli = report.brotli
  if (brotli === undefined) {
    return false
  }
  if (typeof brotli !== 'boolean') {
    issues.push({
      path: 'report.brotli',
      message: formatMessage(MESSAGES.reportBrotliNotBoolean, { received: describe(brotli) }),
    })
    return false
  }
  return brotli
}

function readTerminal(report: Record<string, unknown>, issues: ConfigIssue[]): TerminalMode {
  const terminal = report.terminal
  if (terminal === undefined) {
    return 'summary'
  }
  if (terminal !== 'summary' && terminal !== 'detailed') {
    issues.push({
      path: 'report.terminal',
      message: formatMessage(MESSAGES.reportTerminalInvalid, {
        received: typeof terminal === 'string' ? JSON.stringify(terminal) : describe(terminal),
      }),
    })
    return 'summary'
  }
  return terminal
}

function readReport(report: unknown, issues: ConfigIssue[]): string | undefined {
  if (!isPlainObject(report)) {
    issues.push({
      path: 'report',
      message: formatMessage(MESSAGES.reportNotObject, { received: describe(report) }),
    })
    return undefined
  }
  for (const key of Object.keys(report)) {
    if (!REPORT_KEYS.includes(key)) {
      issues.push({ path: 'report', message: formatMessage(MESSAGES.reportUnknownOption, { key }) })
    }
  }
  return readPath(report, 'json', issues)
}

/** `report.json` or `report.html`: a non-empty path, when set. */
function readPath(
  report: Record<string, unknown>,
  key: 'json' | 'html',
  issues: ConfigIssue[],
): string | undefined {
  const value = report[key]
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string') {
    issues.push({
      path: `report.${key}`,
      message: formatMessage(MESSAGES.reportJsonNotString, { received: describe(value) }),
    })
    return undefined
  }
  if (value.trim() === '') {
    issues.push({ path: `report.${key}`, message: MESSAGES.reportJsonEmpty })
    return undefined
  }
  return value
}

/**
 * Validates the module options: `report` here, everything else with Core. The
 * options object is not modified.
 *
 * @throws {ConfigValidationError} listing every problem found.
 */
export function resolveOptions(options: unknown): ModuleOptions {
  const issues: ConfigIssue[] = []
  let core: unknown = options
  let reportJson: string | undefined
  let reportBrotli = false
  let reportTerminal: TerminalMode = 'summary'
  let reportHtml: string | undefined
  if (isPlainObject(options) && 'report' in options) {
    const { report, ...rest } = options
    core = rest
    if (report !== undefined) {
      reportJson = readReport(report, issues)
      if (isPlainObject(report)) {
        reportBrotli = readBrotli(report, issues)
        reportTerminal = readTerminal(report, issues)
        reportHtml = readPath(report, 'html', issues)
      }
    }
  }
  const result = validateConfig(core)
  if (!result.ok) {
    issues.unshift(...result.issues)
  }
  if (!result.ok || issues.length > 0) {
    throw new ConfigValidationError(issues)
  }
  return { config: result.config, reportJson, reportBrotli, reportTerminal, reportHtml }
}
