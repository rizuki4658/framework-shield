declare const redactedBrand: unique symbol

/**
 * Text that has passed through {@link redact}. Free text derived from build
 * artifacts or third-party error messages must have this type before it
 * reaches a finding, diagnostic, reporter, or log.
 *
 * The brand is a compile-time guarantee only. It cannot prove that the text is
 * free of secrets that `redact` was not told about, so the reporting layer
 * still performs its own runtime checks.
 */
export type RedactedText = string & { readonly [redactedBrand]: true }

export const REDACTION_MASK = '[REDACTED]'
export const DEFAULT_REDACTION_MAX_LENGTH = 200

export interface RedactOptions {
  /** Exact values to mask wherever they occur, e.g. a detected secret. */
  readonly secrets?: readonly string[]
  /** Maximum length of the result in code points, including the ellipsis. */
  readonly maxLength?: number
}

// C0 control characters except tab, line feed, and carriage return, plus DEL
// and C1 control characters. Replacing them keeps terminal escape sequences in
// build artifacts from reaching terminal or HTML reports.
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g
const REPLACEMENT_CHARACTER = '�'
const ELLIPSIS = '…'

/** Masks the given secrets, neutralizes control characters, and truncates the text. */
export function redact(text: string, options: RedactOptions = {}): RedactedText {
  const maxLength = options.maxLength ?? DEFAULT_REDACTION_MAX_LENGTH
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError(`maxLength must be a positive integer, received ${String(maxLength)}`)
  }

  // Longest first, so a secret that contains another secret is masked as a whole.
  // Empty strings are skipped: splitting on '' would separate every character.
  const secrets = (options.secrets ?? [])
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length)

  let result = text
  for (const secret of secrets) {
    result = result.split(secret).join(REDACTION_MASK)
  }
  result = result.replace(CONTROL_CHARACTERS, REPLACEMENT_CHARACTER)

  // Truncate after masking, so a secret can never be cut into an unmasked prefix.
  // Array.from splits by code point, so surrogate pairs are never broken.
  const codePoints = Array.from(result)
  if (codePoints.length > maxLength) {
    result = codePoints.slice(0, maxLength - 1).join('') + ELLIPSIS
  }

  return result as RedactedText
}
