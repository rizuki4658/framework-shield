import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { redact, REDACTION_MASK } from '../types/redaction.js'
import type { RedactedText } from '../types/redaction.js'

export const TEXT_MAX_LENGTH = 1000
export const PATH_MAX_LENGTH = 500

/** Placeholders for local directories that appear in free text, e.g. error messages. */
const BUILD_TOKEN = '<build>'
const CWD_TOKEN = '<cwd>'
const HOME_TOKEN = '~'
/** Placeholder for the user name of the home directory, in snippets. */
const USER_TOKEN = '<user>'

/**
 * Account names that are also ordinary words or common in code: masking them
 * would mask code such as `nuxt-root-element`, so they are left as they are.
 */
const GENERIC_ACCOUNTS: ReadonlySet<string> = new Set([
  'admin',
  'administrator',
  'app',
  'build',
  'builder',
  'circleci',
  'default',
  'docker',
  'guest',
  'jenkins',
  'node',
  'root',
  'runner',
  'ubuntu',
  'user',
  'vagrant',
])

export interface Sanitizer {
  /** Masks secrets and local directories, neutralizes control characters, and truncates. */
  text(value: string, maxLength?: number): RedactedText
  /**
   * `text` for an excerpt cut out of an artifact: also masks a secret or a
   * local directory that the cut split at either edge of the excerpt, and the
   * user name of the home directory as a word, whole or cut at an edge.
   */
  snippet(value: string): RedactedText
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

function homeDirectory(): string | undefined {
  try {
    return homedir()
  } catch {
    return undefined
  }
}

/**
 * The user name in the home directory, its last segment, when masking it
 * cannot mask ordinary words: at least 4 characters, not a generic account.
 */
function userName(home: string | undefined): string | undefined {
  if (home === undefined) {
    return undefined
  }
  const name = win32.basename(home.replace(/[\\/]+$/, ''))
  return name.length >= EDGE_MIN_LENGTH && !GENERIC_ACCOUNTS.has(name.toLowerCase())
    ? name
    : undefined
}

/** A character of an identifier or word: a user name is only masked between others. */
const WORD = /[\p{L}\p{N}_]/u

function isWordAt(value: string, index: number): boolean {
  return index >= 0 && index < value.length && WORD.test(value.charAt(index))
}

/** Masks `name` where it is a whole word, and a part of 4 or more characters cut at an edge. */
function maskUserName(value: string, name: string): string {
  let result = ''
  let index = 0
  for (let found = value.indexOf(name); found !== -1; found = value.indexOf(name, index)) {
    if (!isWordAt(value, found - 1) && !isWordAt(value, found + name.length)) {
      result += value.slice(index, found) + USER_TOKEN
    } else {
      result += value.slice(index, found + name.length)
    }
    index = found + name.length
  }
  result += value.slice(index)
  for (let n = Math.min(name.length - 1, result.length); n >= EDGE_MIN_LENGTH; n -= 1) {
    const start = result.length - n
    if (result.endsWith(name.slice(0, n)) && !isWordAt(result, start - 1)) {
      result = result.slice(0, start) + USER_TOKEN
      break
    }
  }
  for (let n = Math.min(name.length - 1, result.length); n >= EDGE_MIN_LENGTH; n -= 1) {
    if (result.startsWith(name.slice(name.length - n)) && !isWordAt(result, n)) {
      result = USER_TOKEN + result.slice(n)
      break
    }
  }
  return result
}

function localDirectories(rootDir: string, home: string | undefined): [string, string][] {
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

/** The shortest part of a secret or directory at an edge that is masked. */
const EDGE_MIN_LENGTH = 4

/**
 * Masks what the cut of an excerpt split: `value` ending with the start of
 * `whole`, or starting with its end. A directory part must contain a path
 * separator, so that a word such as `ield` is not taken for the end of a path.
 */
function maskEdges(value: string, whole: string, mask: string, separator: boolean): string {
  const ok = (part: string) => part.length >= EDGE_MIN_LENGTH && (!separator || /[\\/]/.test(part))
  let result = value
  for (let n = Math.min(whole.length - 1, result.length); n >= EDGE_MIN_LENGTH; n -= 1) {
    const part = whole.slice(0, n)
    if (ok(part) && result.endsWith(part)) {
      result = result.slice(0, result.length - n) + mask
      break
    }
  }
  for (let n = Math.min(whole.length - 1, result.length); n >= EDGE_MIN_LENGTH; n -= 1) {
    const part = whole.slice(whole.length - n)
    if (ok(part) && result.startsWith(part)) {
      result = mask + result.slice(n)
      break
    }
  }
  return result
}

export function createSanitizer(options: {
  readonly rootDir: string
  readonly secrets: readonly string[]
  /** The home directory; Node.js's `homedir()` when not given. For tests. */
  readonly home?: string | undefined
}): Sanitizer {
  const { secrets } = options
  const home = 'home' in options ? options.home : homeDirectory()
  const directories = localDirectories(options.rootDir, home)
  const user = userName(home)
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

  function snippet(value: string): RedactedText {
    // Whole secrets and directories first, then the parts left at the edges.
    let result: string = text(value)
    for (const secret of secrets) {
      result = maskEdges(result, secret, REDACTION_MASK, false)
    }
    for (const [directory, token] of directories) {
      result = maskEdges(result, directory, token, true)
    }
    if (user !== undefined) {
      result = maskUserName(result, user)
    }
    return result as RedactedText
  }

  return { text, snippet, path }
}
