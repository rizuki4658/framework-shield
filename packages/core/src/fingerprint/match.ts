import { redact } from '../types/redaction.js'
import type { RedactedText } from '../types/redaction.js'

/** Characters of context on each side of a match in a snippet. */
export const SNIPPET_CONTEXT_LENGTH = 40

export interface LiteralScan {
  /** Number of non-overlapping occurrences in the whole text. */
  readonly count: number
  /** Offsets of the first occurrences, at most `keep`, in ascending order. */
  readonly offsets: readonly number[]
}

/** Counts every non-overlapping occurrence of `pattern`, keeping the first `keep` offsets. */
export function scanLiteral(text: string, pattern: string, keep: number): LiteralScan {
  const offsets: number[] = []
  let count = 0
  for (
    let offset = text.indexOf(pattern);
    offset !== -1;
    offset = text.indexOf(pattern, offset + pattern.length)
  ) {
    count += 1
    if (offsets.length < keep) {
      offsets.push(offset)
    }
  }
  return { count, offsets }
}

/**
 * 1-based line and column of an offset. Lines end at `\n` (which also covers
 * `\r\n`); columns count UTF-16 code units, like source maps.
 */
export function locate(text: string, offset: number): { line: number; column: number } {
  let line = 1
  let lineStart = 0
  for (
    let index = text.indexOf('\n');
    index !== -1 && index < offset;
    index = text.indexOf('\n', index + 1)
  ) {
    line += 1
    lineStart = index + 1
  }
  return { line, column: offset - lineStart + 1 }
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/** A redacted excerpt around a match, never the whole artifact. */
export function snippetAt(text: string, offset: number, length: number): RedactedText {
  let start = Math.max(0, offset - SNIPPET_CONTEXT_LENGTH)
  let end = Math.min(text.length, offset + length + SNIPPET_CONTEXT_LENGTH)
  // Widen the window instead of splitting a surrogate pair at its edges.
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) {
    start -= 1
  }
  if (end < text.length && isLowSurrogate(text.charCodeAt(end))) {
    end += 1
  }
  return redact(text.slice(start, end))
}
