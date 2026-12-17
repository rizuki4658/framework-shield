import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { BuildContext } from '../build/context.js'
import { redact } from '../types/redaction.js'

/**
 * Applies optimized content. The pipeline depends on this interface only, so
 * adapters can write elsewhere, e.g. Vite into its in-memory bundle.
 */
export interface ArtifactWriter {
  /** Replaces the content of an existing artifact with UTF-8 text. */
  write(path: string, content: string): Promise<void>
}

function isPlainRelativePath(path: string): boolean {
  return path
    .split('/')
    .every(
      (segment) =>
        segment !== '' &&
        segment !== '.' &&
        segment !== '..' &&
        !segment.includes('\\') &&
        !segment.includes('\0'),
    )
}

function isInside(directory: string, root: string): boolean {
  return directory === root || directory.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * Creates a writer that replaces artifacts of `build` on disk. Each file is
 * written to a temporary file in the same directory, then renamed over the
 * original, so a single file is never left half-written. Writing several
 * files is not atomic as a whole.
 *
 * Only artifacts listed in `build` can be written. Paths that escape the build
 * output, through `..` segments or symbolic links created after the scan, are
 * rejected.
 */
export function createDiskWriter(build: BuildContext): ArtifactWriter {
  let realRoot: Promise<string> | undefined

  async function write(path: string, content: string): Promise<void> {
    const name = JSON.stringify(redact(path))
    if (build.getArtifact(path) === undefined || !isPlainRelativePath(path)) {
      throw new Error(`Refusing to write ${name}: it is not an artifact of this build`)
    }

    const segments = path.split('/')
    const fileName = segments.pop() as string
    realRoot ??= fs.realpath(build.metadata.rootDir)
    const [root, directory] = await Promise.all([
      realRoot,
      fs.realpath(join(build.metadata.rootDir, ...segments)),
    ])
    if (!isInside(directory, root)) {
      throw new Error(`Refusing to write ${name}: its directory resolves outside the build output`)
    }
    const target = join(directory, fileName)
    const stats = await fs.lstat(target)
    if (!stats.isFile()) {
      throw new Error(`Refusing to write ${name}: it is no longer a regular file`)
    }

    // A dot file next to the target, so the rename never crosses file systems.
    const temporary = join(directory, `.${fileName}.${randomBytes(6).toString('hex')}.tmp`)
    let handle: FileHandle | undefined
    let created = false
    try {
      // `wx` fails if the file exists, so a file we did not create is never
      // written to or removed.
      handle = await fs.open(temporary, 'wx')
      created = true
      await handle.writeFile(content, 'utf8')
      await handle.chmod(stats.mode & 0o7777)
      await handle.sync()
      await handle.close()
      handle = undefined
      await fs.rename(temporary, target)
    } catch (error) {
      await handle?.close().catch(() => undefined)
      if (created) {
        await fs.unlink(temporary).catch(() => undefined)
      }
      throw error
    }
  }

  return Object.freeze({ write })
}
