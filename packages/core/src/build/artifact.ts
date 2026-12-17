import { posix } from 'node:path'

export const ARTIFACT_KINDS = ['script', 'style', 'html', 'sourcemap', 'asset', 'other'] as const
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]

/** A regular file in the build output. */
export interface BuildArtifact {
  /** POSIX path relative to the build output root, e.g. `assets/index-a1b2.js`. */
  readonly path: string
  readonly kind: ArtifactKind
  /** Size on disk in bytes. */
  readonly size: number
}

const ASSET_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.wasm',
]

const KIND_BY_EXTENSION: ReadonlyMap<string, ArtifactKind> = new Map<string, ArtifactKind>([
  ['.js', 'script'],
  ['.mjs', 'script'],
  ['.cjs', 'script'],
  ['.css', 'style'],
  ['.html', 'html'],
  ['.htm', 'html'],
  ['.map', 'sourcemap'],
  ...ASSET_EXTENSIONS.map((extension): [string, ArtifactKind] => [extension, 'asset']),
])

/** Classifies an artifact by its file extension, ignoring case. */
export function classifyArtifact(path: string): ArtifactKind {
  return KIND_BY_EXTENSION.get(posix.extname(path).toLowerCase()) ?? 'other'
}
