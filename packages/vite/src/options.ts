// Separates the adapter-only options from the Framework Shield configuration,
// which Core validates and which rejects unknown options.

import { ConfigValidationError, validateConfig } from '@framework-shield/core'
import type { ConfigIssue, ResolvedConfig } from '@framework-shield/core'

/** Adapter-only options of the JSON report. */
export interface ReportOptions {
  /** Path of the JSON report, relative to the Vite root. Opt-in. */
  readonly json?: string
}

const REPORT_KEYS: readonly string[] = ['json']

export interface AdapterOptions {
  readonly config: ResolvedConfig
  /** The validated `report.json`, when set. */
  readonly reportJson: string | undefined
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

function readReport(report: unknown, issues: ConfigIssue[]): string | undefined {
  if (!isPlainObject(report)) {
    issues.push({ path: 'report', message: `expected an object, received ${describe(report)}.` })
    return undefined
  }
  for (const key of Object.keys(report)) {
    if (!REPORT_KEYS.includes(key)) {
      issues.push({
        path: 'report',
        message: `unknown option ${JSON.stringify(key)}. Valid options: "json".`,
      })
    }
  }
  const json = report.json
  if (json === undefined) {
    return undefined
  }
  if (typeof json !== 'string') {
    issues.push({ path: 'report.json', message: `expected a string, received ${describe(json)}.` })
    return undefined
  }
  if (json.trim() === '') {
    issues.push({ path: 'report.json', message: 'expected a non-empty path.' })
    return undefined
  }
  return json
}

/**
 * Validates the plugin options: `report` here, everything else with Core.
 * The options object is not modified.
 *
 * @throws {ConfigValidationError} listing every problem found.
 */
export function resolveOptions(options: unknown): AdapterOptions {
  const issues: ConfigIssue[] = []
  let core: unknown = options
  let reportJson: string | undefined
  if (isPlainObject(options) && 'report' in options) {
    const { report, ...rest } = options
    core = rest
    if (report !== undefined) {
      reportJson = readReport(report, issues)
    }
  }
  const result = validateConfig(core)
  if (!result.ok) {
    issues.unshift(...result.issues)
  }
  if (!result.ok || issues.length > 0) {
    throw new ConfigValidationError(issues)
  }
  return { config: result.config, reportJson }
}
