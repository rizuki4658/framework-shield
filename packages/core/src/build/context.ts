import { promises as fs } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { Diagnostic } from '../types/finding.js'
import { redact } from '../types/redaction.js'
import { classifyArtifact } from './artifact.js'
import type { BuildArtifact } from './artifact.js'

export interface BuildMetadata {
  /** Absolute path of the scanned build output directory. */
  readonly rootDir: string
  readonly artifactCount: number
  /** Sum of all artifact sizes in bytes. */
  readonly totalSize: number
}

/**
 * Read-only view of a build output directory, shared by every analyzer.
 * Independent of the bundler or framework that produced the output.
 */
export interface BuildContext {
  readonly metadata: BuildMetadata
  /** Every regular file in the output, sorted by path. */
  readonly artifacts: readonly BuildArtifact[]
  /**
   * Problems found while scanning, e.g. skipped symbolic links. An `error`
   * diagnostic (a directory that could not be read) makes the audit incomplete.
   */
  readonly diagnostics: readonly Diagnostic[]
  getArtifact(path: string): BuildArtifact | undefined
  /** Reads an artifact as UTF-8 text. Only paths listed in `artifacts` can be read. */
  readText(path: string): Promise<string>
  /** Reads an artifact as raw bytes. Only paths listed in `artifacts` can be read. */
  readBytes(path: string): Promise<Uint8Array>
}

export interface CreateBuildContextOptions {
  /** Build output directory, e.g. `dist`. Relative paths resolve against the working directory. */
  readonly rootDir: string
}

function toPosixPath(path: string): string {
  return path.split(sep).join('/')
}

function compareByPath(a: string, b: string): number {
  // Code-unit order, not localeCompare: the result must not depend on the locale.
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** The error code of a file system error, such as `EACCES`. Never its message: it names the path. */
function errorCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? code : 'unknown error'
}

async function scanDirectory(
  rootDir: string,
  directory: string,
  artifacts: BuildArtifact[],
  diagnostics: Diagnostic[],
): Promise<void> {
  let entries
  try {
    entries = await fs.readdir(directory, { withFileTypes: true })
  } catch (error) {
    // Reported, not thrown: the error message names the absolute path. The
    // error level makes the audit incomplete, so the files of the directory
    // are never treated as audited.
    const path = toPosixPath(relative(rootDir, directory))
    const code = errorCode(error)
    diagnostics.push(
      path === ''
        ? {
            level: 'error',
            code: 'unreadable-directory',
            message: redact(
              `Could not read the build output directory (${code}). Its contents are not audited.`,
            ),
          }
        : {
            level: 'error',
            code: 'unreadable-directory',
            message: redact(
              `Could not read the directory "${path}" (${code}). Its contents are not audited.`,
            ),
            file: path,
          },
    )
    return
  }
  for (const entry of entries) {
    const absolutePath = join(directory, entry.name)
    const path = toPosixPath(relative(rootDir, absolutePath))

    if (entry.isSymbolicLink()) {
      // Links are not followed: they can point outside the output or form cycles.
      diagnostics.push({
        level: 'warning',
        code: 'symlink-skipped',
        message: redact(`Skipped symbolic link "${path}". Symbolic links are not followed.`),
        file: path,
      })
    } else if (entry.isDirectory()) {
      await scanDirectory(rootDir, absolutePath, artifacts, diagnostics)
    } else if (entry.isFile()) {
      const { size } = await fs.stat(absolutePath)
      artifacts.push(Object.freeze({ path, kind: classifyArtifact(path), size }))
    } else {
      diagnostics.push({
        level: 'warning',
        code: 'unsupported-entry',
        message: redact(`Skipped "${path}". It is not a regular file or directory.`),
        file: path,
      })
    }
  }
}

/**
 * Scans a build output directory and returns a read-only context for analyzers.
 *
 * @throws {Error} when `rootDir` does not exist or is not a directory.
 */
export async function createBuildContext(
  options: CreateBuildContextOptions,
): Promise<BuildContext> {
  const rootDir = resolve(options.rootDir)

  let isDirectory: boolean
  try {
    isDirectory = (await fs.stat(rootDir)).isDirectory()
  } catch (error) {
    if (isNotFoundError(error)) {
      // eslint-disable-next-line preserve-caught-error -- Error `cause` requires Node.js 16.9; ENOENT carries no extra information
      throw new Error(`Build output directory not found: ${rootDir}`)
    }
    throw error
  }
  if (!isDirectory) {
    throw new Error(`Build output path is not a directory: ${rootDir}`)
  }

  const artifacts: BuildArtifact[] = []
  const diagnostics: Diagnostic[] = []
  await scanDirectory(rootDir, rootDir, artifacts, diagnostics)
  artifacts.sort((a, b) => compareByPath(a.path, b.path))
  diagnostics.sort((a, b) => compareByPath(a.file ?? '', b.file ?? ''))

  const byPath = new Map(artifacts.map((artifact) => [artifact.path, artifact]))

  function absolutePathOf(path: string): string {
    if (!byPath.has(path)) {
      throw new Error(`Unknown artifact ${JSON.stringify(redact(path))}`)
    }
    return join(rootDir, ...path.split('/'))
  }

  return Object.freeze({
    metadata: Object.freeze({
      rootDir,
      artifactCount: artifacts.length,
      totalSize: artifacts.reduce((total, artifact) => total + artifact.size, 0),
    }),
    artifacts: Object.freeze(artifacts),
    diagnostics: Object.freeze(diagnostics),
    getArtifact: (path: string) => byPath.get(path),
    readText: async (path: string) => fs.readFile(absolutePathOf(path), 'utf8'),
    readBytes: async (path: string): Promise<Uint8Array> => fs.readFile(absolutePathOf(path)),
  })
}
