import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { ArtifactKind } from '../build/artifact.js'
import type { BuildContext } from '../build/context.js'
import type { BudgetCompression } from '../config/config.js'

const gzipAsync = promisify(gzip)
const brotliAsync = promisify(brotliCompress)

/**
 * Budget category of an artifact. Categories are mutually exclusive: every
 * artifact belongs to exactly one. Artifacts of kind `other` only count
 * towards `all`; source maps are not measured.
 */
export type BundleCategory = 'script' | 'style' | 'html' | 'asset' | 'other'

const CATEGORY_BY_KIND: Readonly<Record<Exclude<ArtifactKind, 'sourcemap'>, BundleCategory>> = {
  script: 'script',
  style: 'style',
  html: 'html',
  asset: 'asset',
  other: 'other',
}

export const GZIP_LEVEL = 9
export const BROTLI_QUALITY = 11

export interface MeasureBundleOptions {
  /** Compressed size to measure besides the raw size. Default: `'gzip'`. */
  readonly compression?: BudgetCompression
}

export interface MeasuredArtifact {
  /** POSIX path relative to the build output. */
  readonly path: string
  readonly category: BundleCategory
  /** Size in bytes. */
  readonly raw: number
  /** Compressed size in bytes; absent when the compression is `'none'`. */
  readonly compressed?: number
}

export interface CategoryTotal {
  readonly artifacts: number
  readonly raw: number
  readonly compressed?: number
}

export interface BundleMeasurement {
  readonly compression: BudgetCompression
  /**
   * The compression settings and the runtime that produced the compressed
   * sizes. Compressed sizes can differ between zlib and Brotli versions.
   */
  readonly runtime: {
    readonly node: string
    readonly zlib: string
    readonly brotli?: string
    readonly gzipLevel: number
    readonly brotliQuality: number
  }
  /** Every artifact except source maps, sorted by path. */
  readonly artifacts: readonly MeasuredArtifact[]
  readonly categories: Readonly<Record<BundleCategory, CategoryTotal>>
  /** Every measured artifact, each counted once. */
  readonly all: CategoryTotal
}

async function compress(bytes: Uint8Array, compression: BudgetCompression): Promise<number> {
  if (compression === 'gzip') {
    return (await gzipAsync(bytes, { level: GZIP_LEVEL })).length
  }
  return (
    await brotliAsync(bytes, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
      },
    })
  ).length
}

function sum(artifacts: readonly MeasuredArtifact[], measured: boolean): CategoryTotal {
  return {
    artifacts: artifacts.length,
    raw: artifacts.reduce((total, artifact) => total + artifact.raw, 0),
    ...(measured
      ? { compressed: artifacts.reduce((total, artifact) => total + (artifact.compressed ?? 0), 0) }
      : {}),
  }
}

/**
 * Measures the raw size of every artifact except source maps, and its
 * compressed size unless the compression is `'none'`. With `'none'` no
 * artifact is read; the sizes come from the build context.
 */
export async function measureBundle(
  build: BuildContext,
  options: MeasureBundleOptions = {},
): Promise<BundleMeasurement> {
  const compression = options.compression ?? 'gzip'
  const artifacts: MeasuredArtifact[] = []
  for (const artifact of build.artifacts) {
    if (artifact.kind === 'sourcemap') {
      continue
    }
    const category = CATEGORY_BY_KIND[artifact.kind]
    if (compression === 'none') {
      artifacts.push({ path: artifact.path, category, raw: artifact.size })
      continue
    }
    const bytes = await build.readBytes(artifact.path)
    artifacts.push({
      path: artifact.path,
      category,
      raw: bytes.length,
      compressed: await compress(bytes, compression),
    })
  }

  const measured = compression !== 'none'
  const of = (category: BundleCategory) =>
    sum(
      artifacts.filter((artifact) => artifact.category === category),
      measured,
    )
  const { versions } = process
  return {
    compression,
    runtime: {
      node: versions.node,
      zlib: versions.zlib,
      ...(versions['brotli'] === undefined ? {} : { brotli: versions['brotli'] }),
      gzipLevel: GZIP_LEVEL,
      brotliQuality: BROTLI_QUALITY,
    },
    artifacts,
    categories: {
      script: of('script'),
      style: of('style'),
      html: of('html'),
      asset: of('asset'),
      other: of('other'),
    },
    all: sum(artifacts, measured),
  }
}
