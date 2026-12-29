// Where the JSON and HTML reports may be written, and writing them, with
// Core's isPathInside and writeReportFile; the messages are the plugin's.

import {
  isPathInside,
  ReportWriteError,
  writeReportFile as writeFile,
} from '@framework-shield/core'
import { relative, resolve, sep } from 'node:path'
import { formatMessage, MESSAGES } from './messages.js'

/** Whether `path` is `dir` or inside it: Core's `isPathInside`. */
export const isInside = isPathInside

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
 * Symlinks in the existing parts of the paths are resolved, so a link into a
 * protected directory is rejected too.
 */
export function unsafeReason(
  root: string,
  file: string,
  directories: readonly Protected[],
): string | undefined {
  for (const { name, dir } of directories) {
    if (dir !== '' && isPathInside(dir, file)) {
      return formatMessage(MESSAGES.reportInsideDeployed, {
        path: displayPath(root, file),
        option: name,
        dir: displayPath(root, dir),
      })
    }
  }
  return undefined
}

/** The format of a report file. */
export type ReportKind = 'json' | 'html'

/**
 * Writes the report atomically with Core's `writeReportFile`.
 *
 * @throws {Error} naming the path relative to `root` and the error code only.
 */
export async function writeReportFile(
  root: string,
  file: string,
  content: string,
  kind: ReportKind = 'json',
): Promise<void> {
  try {
    await writeFile(file, content)
  } catch (error) {
    // Core's error has no path; the message here names it relative to the root.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      formatMessage(kind === 'json' ? MESSAGES.reportWriteFailed : MESSAGES.htmlReportWriteFailed, {
        path: displayPath(root, file),
        code: error instanceof ReportWriteError ? error.code : 'UNKNOWN',
      }),
    )
  }
}

export function reportFilePath(root: string, path: string): string {
  return resolve(root, path)
}
