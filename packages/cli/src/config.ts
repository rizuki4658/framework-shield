// Loads the configuration file of the CLI: framework-shield.config.json or
// framework-shield.config.mjs in the working directory, or the file given with
// --config. The file holds the Framework Shield configuration plus `report`.

import { readFileSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULT_CONFIG, validateConfig } from '@framework-shield/core'
import type { ConfigIssue, ResolvedConfig } from '@framework-shield/core'
import { UsageError } from './args.js'
import type { TerminalMode } from './args.js'
import { formatMessage, MESSAGES } from './messages.js'

export const CONFIG_FILES = ['framework-shield.config.json', 'framework-shield.config.mjs'] as const

const EXTENSIONS: readonly string[] = ['.json', '.mjs']
const REPORT_KEYS: readonly string[] = ['json', 'brotli', 'terminal', 'html']

export interface CliConfig {
  readonly config: ResolvedConfig
  /** The file name, or the --config value as given; `undefined` without a file. */
  readonly file: string | undefined
  /** `report.json` of the file, as written there. */
  readonly reportJson: string | undefined
  /** `report.json` resolved against the folder of the file. */
  readonly reportJsonPath: string | undefined
  /** `report.brotli` of the file: `false` when not set. */
  readonly reportBrotli: boolean
  /** `report.terminal` of the file: `'summary'` when not set. */
  readonly reportTerminal: TerminalMode
  /** `report.html` of the file, as written there. */
  readonly reportHtml: string | undefined
  /** `report.html` resolved against the folder of the file. */
  readonly reportHtmlPath: string | undefined
}

export interface LoadConfigOptions {
  /** The working directory: where files are looked for and --config is resolved. */
  readonly cwd: string
  /** The --config value, when given. */
  readonly configPath?: string | undefined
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

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** The file to load, or `undefined` when there is none. */
function findConfigFile(options: LoadConfigOptions): { path: string; file: string } | undefined {
  const { cwd, configPath } = options
  if (configPath !== undefined) {
    const path = resolve(cwd, configPath)
    if (!EXTENSIONS.includes(extname(path))) {
      throw new UsageError(formatMessage(MESSAGES.configUnsupported, { file: configPath }))
    }
    let stats
    try {
      stats = statSync(path)
    } catch {
      throw new UsageError(formatMessage(MESSAGES.configNotFound, { file: configPath }))
    }
    if (!stats.isFile()) {
      throw new UsageError(formatMessage(MESSAGES.configNotFile, { file: configPath }))
    }
    return { path, file: configPath }
  }
  const found = CONFIG_FILES.filter((name) => isFile(resolve(cwd, name)))
  if (found.length > 1) {
    throw new UsageError(MESSAGES.configAmbiguous)
  }
  const [name] = found
  return name === undefined ? undefined : { path: resolve(cwd, name), file: name }
}

function errorParts(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/** The raw contents of the file: parsed JSON, or the default export of the module. */
async function readConfigFile(path: string, file: string): Promise<unknown> {
  if (extname(path) === '.json') {
    let text: string
    try {
      text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
    } catch (error) {
      throw new UsageError(formatMessage(MESSAGES.configLoadFailed, { file, ...errorParts(error) }))
    }
    try {
      return JSON.parse(text) as unknown
    } catch (error) {
      throw new UsageError(
        formatMessage(MESSAGES.configInvalidJson, { file, message: errorParts(error).message }),
      )
    }
  }
  let module: Record<string, unknown>
  try {
    module = (await import(pathToFileURL(path).href)) as Record<string, unknown>
  } catch (error) {
    throw new UsageError(formatMessage(MESSAGES.configLoadFailed, { file, ...errorParts(error) }))
  }
  if (!('default' in module)) {
    throw new UsageError(formatMessage(MESSAGES.configNoDefault, { file }))
  }
  return module.default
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

/** Validates the file contents: `report` here, everything else with Core. */
function validateContents(
  contents: unknown,
  file: string,
): Omit<CliConfig, 'reportJsonPath' | 'reportHtmlPath'> {
  const issues: ConfigIssue[] = []
  let core = contents
  let reportJson: string | undefined
  let reportBrotli = false
  let reportTerminal: TerminalMode = 'summary'
  let reportHtml: string | undefined
  if (isPlainObject(contents) && 'report' in contents) {
    const { report, ...rest } = contents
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
  // An empty or missing file is an error, not the defaults.
  const result = validateConfig(core === undefined ? null : core)
  if (!result.ok) {
    issues.unshift(...result.issues)
  }
  if (!result.ok || issues.length > 0) {
    const text = issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join('\n')
    throw new UsageError(formatMessage(MESSAGES.invalidConfig, { file, issues: text }))
  }
  return { config: result.config, file, reportJson, reportBrotli, reportTerminal, reportHtml }
}

/**
 * Finds, loads and validates the configuration file. Without a file, the
 * result is Core's default configuration.
 *
 * @throws {UsageError} for a missing, ambiguous, unreadable or invalid file.
 */
export async function loadConfig(options: LoadConfigOptions): Promise<CliConfig> {
  const found = findConfigFile(options)
  if (found === undefined) {
    return {
      config: DEFAULT_CONFIG,
      file: undefined,
      reportJson: undefined,
      reportJsonPath: undefined,
      reportBrotli: false,
      reportTerminal: 'summary',
      reportHtml: undefined,
      reportHtmlPath: undefined,
    }
  }
  const contents = await readConfigFile(found.path, found.file)
  const loaded = validateContents(contents, found.file)
  return {
    ...loaded,
    reportJsonPath:
      loaded.reportJson === undefined ? undefined : resolve(dirname(found.path), loaded.reportJson),
    reportHtmlPath:
      loaded.reportHtml === undefined ? undefined : resolve(dirname(found.path), loaded.reportHtml),
  }
}
