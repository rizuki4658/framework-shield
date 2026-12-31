// Reading a JSON report written earlier, of schema version 1 or 2. The text is
// untrusted: it is checked against the schema of its version before anything
// uses it, and no value from it ever appears in an error message.

import { printable } from './format.js'
import type { Report, ReportV1 } from './report.js'
import { REPORT_SCHEMA, REPORT_SCHEMA_V1 } from './schema.js'
import { validateSchema } from './schema-validator.js'

/** The largest report `readReport` accepts: 50 MiB of UTF-8. */
export const REPORT_MAX_BYTES = 50 * 1024 * 1024

/** A report read by `readReport`, by its schema version. */
export type ReadReport =
  | { readonly schemaVersion: 2; readonly report: Report }
  | { readonly schemaVersion: 1; readonly report: ReportV1 }

export type ReportReadErrorCode =
  'invalid-json' | 'unsupported-version' | 'invalid-report' | 'too-large'

/** The JSON Pointers named in a `ReportReadError`, at most. */
const MAX_PATHS = 5
/** The longest JSON Pointer named, in characters. */
const MAX_PATH_LENGTH = 120

const MESSAGES: Readonly<Record<ReportReadErrorCode, string>> = {
  'invalid-json': 'The report is not valid JSON.',
  'unsupported-version': 'The report has no supported schemaVersion (1 or 2).',
  'invalid-report': 'The report does not match the schema of its version',
  'too-large': `The report is larger than ${String(REPORT_MAX_BYTES / 1024 / 1024)} MiB.`,
}

/**
 * A report that could not be read. The message names the problem and, for
 * `invalid-report`, the JSON Pointers of the first invalid values, escaped and
 * shortened; it never contains a value of the report.
 */
export class ReportReadError extends Error {
  readonly code: ReportReadErrorCode
  /** JSON Pointers of the first invalid values, for `invalid-report`. */
  readonly paths: readonly string[]

  constructor(code: ReportReadErrorCode, paths: readonly string[] = []) {
    const shown = paths.slice(0, MAX_PATHS).map((path) => {
      const text = printable(path)
      return text.length > MAX_PATH_LENGTH ? `${text.slice(0, MAX_PATH_LENGTH - 1)}…` : text
    })
    super(
      code === 'invalid-report'
        ? `${MESSAGES[code]}: ${shown.map((path) => JSON.stringify(path)).join(', ')}.`
        : MESSAGES[code],
    )
    this.name = 'ReportReadError'
    this.code = code
    this.paths = Object.freeze(shown)
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}

/** Whether the UTF-8 encoding of `text` is longer than the limit, without encoding it. */
function tooLarge(text: string): boolean {
  // Every UTF-16 code unit is at least one byte, and at most three.
  if (text.length > REPORT_MAX_BYTES) return true
  if (text.length * 3 <= REPORT_MAX_BYTES) return false
  return Buffer.byteLength(text, 'utf8') > REPORT_MAX_BYTES
}

/**
 * Reads a JSON report of schema version 1 or 2, such as a file written by the
 * Vite plugin, the Nuxt module, or the CLI. The report is validated against
 * the schema of its version and frozen. Its text fields are not trusted: the
 * terminal and HTML formatters escape them.
 *
 * @throws {ReportReadError} `too-large` above 50 MiB, `invalid-json`,
 *   `unsupported-version`, or `invalid-report`.
 */
export function readReport(text: string): ReadReport {
  if (tooLarge(text)) {
    throw new ReportReadError('too-large')
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // Also a RangeError for JSON nested too deeply to parse.
    throw new ReportReadError('invalid-json')
  }
  const version =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as { schemaVersion?: unknown }).schemaVersion
      : undefined
  if (version !== 1 && version !== 2) {
    throw new ReportReadError('unsupported-version')
  }
  const errors = validateSchema(version === 2 ? REPORT_SCHEMA : REPORT_SCHEMA_V1, value, MAX_PATHS)
  if (errors.length > 0) {
    throw new ReportReadError('invalid-report', errors)
  }
  return deepFreeze(
    version === 2
      ? { schemaVersion: 2, report: value as Report }
      : { schemaVersion: 1, report: value as ReportV1 },
  )
}
