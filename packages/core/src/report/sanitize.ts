import { homedir } from 'node:os'
import { posix } from 'node:path'
import { redact } from '../types/redaction.js'
import type { RedactedText } from '../types/redaction.js'

export const TEXT_MAX_LENGTH = 1000
export const PATH_MAX_LENGTH = 500

/** Placeholders for local directories that appear in free text, e.g. error messages. */
const BUILD_TOKEN = '<build>'
const CWD_TOKEN = '<cwd>'
const HOME_TOKEN = '~'

export interface Sanitizer {
  /** Masks secrets and local directories, neutralizes control characters, and truncates. */
  text(value: string, maxLength?: number): RedactedText
  /**
   * Normalizes a path to POSIX form relative to the build output. Returns
   * `undefined` for paths that are absolute outside the output or escape it.
   */
  path(value: unknown): string | undefined
}

function toForwardSlashes(path: string): string {
  return path.replace(/\\/g, '/')
}

function isDrivePath(path: string): boolean {
  return /^[A-Za-z]:\//.test(path)
}

function startsWithPath(path: string, root: string): boolean {
  // Windows paths compare case-insensitively.
  const [a, b] = isDrivePath(root) ? [path.toLowerCase(), root.toLowerCase()] : [path, root]
  return a.startsWith(`${b}/`)
}

function localDirectories(rootDir: string): [string, string][] {
  let home: string | undefined
  try {
    home = homedir()
  } catch {
    home = undefined
  }
  const entries: [string | undefined, string][] = [
    [rootDir, BUILD_TOKEN],
    [process.cwd(), CWD_TOKEN],
    [home, HOME_TOKEN],
  ]
  const directories: [string, string][] = []
  for (const [directory, token] of entries) {
    // A root such as `/` or `C:\` would mask every path separator.
    if (directory === undefined || /^(?:[A-Za-z]:)?[\\/]*$/.test(directory)) {
      continue
    }
    const trimmed = directory.replace(/[\\/]+$/, '')
    directories.push([trimmed, token], [toForwardSlashes(trimmed), token])
  }
  // Longest first, so the build directory wins over the home directory that contains it.
  return directories.sort((a, b) => b[0].length - a[0].length)
}

export function createSanitizer(options: {
  readonly rootDir: string
  readonly secrets: readonly string[]
}): Sanitizer {
  const { secrets } = options
  const directories = localDirectories(options.rootDir)
  const root = toForwardSlashes(options.rootDir).replace(/\/+$/, '')

  function text(value: string, maxLength = TEXT_MAX_LENGTH): RedactedText {
    // Secrets first, so masking a directory can never split a secret.
    let result: string = redact(value, { secrets, maxLength: Number.MAX_SAFE_INTEGER })
    for (const [directory, token] of directories) {
      result = result.split(directory).join(token)
    }
    return redact(result, { maxLength })
  }

  function path(value: unknown): string | undefined {
    if (typeof value !== 'string' || value === '') {
      return undefined
    }
    let candidate = toForwardSlashes(value)
    if (startsWithPath(candidate, root)) {
      candidate = candidate.slice(root.length + 1)
    }
    // Absolute POSIX, UNC (`//server`), and drive paths outside the output.
    if (candidate.startsWith('/') || /^[A-Za-z]:/.test(candidate)) {
      return undefined
    }
    const normalized = posix.normalize(candidate)
    if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
      return undefined
    }
    return text(normalized, PATH_MAX_LENGTH)
  }

  return { text, path }
}
