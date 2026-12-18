// Writes the JSON report outside of the deployed output.

import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { formatMessage, MESSAGES } from './messages.js'

/** Whether `path` is `dir` or inside it, by path segments, not string prefix. */
export function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * The path with symlinks resolved in its longest existing part. The rest may
 * not exist yet, e.g. a report directory that is created later.
 */
function realPath(path: string): string {
  const missing: string[] = []
  let current = path
  for (;;) {
    try {
      return join(realpathSync(current), ...missing.reverse())
    } catch {
      const parent = dirname(current)
      if (parent === current) {
        return path
      }
      missing.push(basename(current))
      current = parent
    }
  }
}

/** A path for messages: relative to the root, never absolute. */
export function displayPath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/') || '.'
}

export interface Protected {
  /** Option name, e.g. `build.outDir`. */
  readonly name: string
  /** Absolute directory, or `''` when it is disabled (`publicDir: false`). */
  readonly dir: string
}

/**
 * Why the report must not be written to `file`, or `undefined` when it may.
 * Symlinks in the parent directories are resolved, so a link into a protected
 * directory is rejected too. The file itself is replaced, not followed.
 */
export function unsafeReason(
  root: string,
  file: string,
  directories: readonly Protected[],
): string | undefined {
  const realFile = join(realPath(dirname(file)), basename(file))
  for (const { name, dir } of directories) {
    if (dir === '') {
      continue
    }
    if (isInside(dir, file) || isInside(realPath(dir), realFile)) {
      return formatMessage(MESSAGES.reportInsideDeployed, {
        path: displayPath(root, file),
        option: name,
        dir: displayPath(root, dir),
      })
    }
  }
  return undefined
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'unknown error'
}

/**
 * Writes the report to a temporary file next to `file` and renames it, so the
 * file is either the previous report or the complete new one.
 *
 * @throws {Error} naming the path relative to `root` and the error code only,
 *   since filesystem error messages contain absolute paths.
 */
export async function writeReportFile(root: string, file: string, content: string): Promise<void> {
  const temp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(temp, content, { flag: 'wx' })
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    // The cause is left out on purpose: its message contains absolute paths.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      formatMessage(MESSAGES.reportWriteFailed, {
        path: displayPath(root, file),
        code: errorCode(error),
      }),
    )
  }
}

export function reportFilePath(root: string, json: string): string {
  return resolve(root, json)
}
