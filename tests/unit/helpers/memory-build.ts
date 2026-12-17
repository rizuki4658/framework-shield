import type { ArtifactKind, BuildContext } from '@framework-shield/core'

export interface MemoryFile {
  readonly path: string
  readonly kind: ArtifactKind
  /** Text content, or raw bytes for content that is not valid UTF-8. */
  readonly content: string | Uint8Array
}

/** In-memory build context. Artifacts are sorted by path, like `createBuildContext`. */
export function memoryBuild(files: readonly MemoryFile[]): BuildContext {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1))
  const bytes = new Map(
    sorted.map((file) => [
      file.path,
      typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content,
    ]),
  )
  const artifacts = sorted.map(({ path, kind }) => ({
    path,
    kind,
    size: (bytes.get(path) as Uint8Array).length,
  }))
  const read = (path: string): Promise<Uint8Array> => {
    const content = bytes.get(path)
    return content === undefined
      ? Promise.reject(new Error(`Unknown artifact "${path}"`))
      : Promise.resolve(content)
  }
  return {
    metadata: { rootDir: '/build', artifactCount: artifacts.length, totalSize: 0 },
    artifacts,
    diagnostics: [],
    getArtifact: (path) => artifacts.find((artifact) => artifact.path === path),
    readText: async (path) => Buffer.from(await read(path)).toString('utf8'),
    readBytes: read,
  }
}

export function script(path: string, content: string): MemoryFile {
  return { path, kind: 'script', content }
}
