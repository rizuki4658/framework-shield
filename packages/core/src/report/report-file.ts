// Writing a report file, and checking where it may go. Framework-agnostic:
// the adapters and the CLI decide which directories are off limits.

import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

type PathApi = Pick<typeof path, 'isAbsolute' | 'relative' | 'resolve' | 'sep'>

/**
 * Whether `child` is `parent` or inside it, comparing path segments, not
 * strings: `/a/dist-report` is not inside `/a/dist`. Exported for tests with
 * Windows paths.
 *
 * @internal
 */
export function isInsideLexically(pathApi: PathApi, parent: string, child: string): boolean {
  const rel = pathApi.relative(pathApi.resolve(parent), pathApi.resolve(child))
  return (
    rel === '' || (rel !== '..' && !rel.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(rel))
  )
}

/**
 * The path with symlinks resolved in its longest existing part; the rest may
 * not exist yet, such as a report directory that is created later.
 */
function realPath(target: string): string {
  const missing: string[] = []
  let current = path.resolve(target)
  for (;;) {
    try {
      return path.join(realpathSync(current), ...missing.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) {
        return path.resolve(target)
      }
      missing.push(path.basename(current))
      current = parent
    }
  }
}

/**
 * Whether `target` is `dir` or inside it. Relative paths are resolved against
 * the working directory. Paths are compared by segments, both as written and
 * with symlinks resolved in their existing parts, so a link into `dir`, or a
 * path below such a link that does not exist yet, counts as inside.
 */
export function isPathInside(dir: string, target: string): boolean {
  return (
    isInsideLexically(path, dir, target) || isInsideLexically(path, realPath(dir), realPath(target))
  )
}

/**
 * Whether `a` and `b` are the same file: compared by segments as written, and
 * with symlinks resolved in their existing parts, so `reports/fs.json` and
 * `reports-alias/fs.json` are the same when `reports-alias` links to
 * `reports`, also before the file exists. Relative paths are resolved against
 * the working directory; Windows paths are compared without regard to case.
 */
export function isSamePath(a: string, b: string): boolean {
  const same = (x: string, y: string) =>
    isInsideLexically(path, x, y) && isInsideLexically(path, y, x)
  return same(a, b) || same(realPath(a), realPath(b))
}

/** A report file that could not be written. The message never contains a path. */
export class ReportWriteError extends Error {
  /** The file system error code, such as `EACCES` or `ENOSPC`, or `UNKNOWN`. */
  readonly code: string

  constructor(code: string) {
    super(`The report file could not be written (${code}).`)
    this.name = 'ReportWriteError'
    this.code = code
  }
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'UNKNOWN'
}

/**
 * Writes `content` to `file`, creating its parent directories. The content is
 * written to a temporary file next to `file` and renamed onto it, so `file` is
 * either the previous version or the complete new one (on one file system);
 * the temporary file is removed when writing fails.
 *
 * @throws {ReportWriteError} with the error code only: file system error
 *   messages contain absolute paths, so the original error is not attached.
 */
export async function writeReportFile(file: string, content: string): Promise<void> {
  const target = path.resolve(file)
  const dir = path.dirname(target)
  const temp = path.join(dir, `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(temp, content, { flag: 'wx' })
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw new ReportWriteError(errorCode(error))
  }
}
