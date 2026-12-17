import { performance } from 'node:perf_hooks'
import { TextDecoder } from 'node:util'
import type { BuildArtifact } from '../build/artifact.js'
import type { BuildContext } from '../build/context.js'
import type { ResolvedConfig } from '../config/config.js'
import type { Diagnostic } from '../types/finding.js'
import { redact } from '../types/redaction.js'
import { OPTIMIZABLE_ARTIFACT_KINDS } from './optimizer.js'
import type { Optimizer } from './optimizer.js'
import { findProtectedArtifacts } from './protection.js'
import type { ArtifactWriter } from './writer.js'

/** `apply` when `optimize` is enabled; otherwise `dry-run`, which never calls the writer. */
export type OptimizationMode = 'dry-run' | 'apply'

/**
 * - `completed`: every optimizer completed, and in `apply` mode every change was written.
 * - `partial`: at least one optimizer failed. Its changes were discarded; the
 *   others were kept.
 * - `error`: the writer failed. The build output may be partially optimized.
 *   Takes precedence over the others.
 */
export type OptimizationStatus = 'completed' | 'partial' | 'error'

export type OptimizerStatus = 'completed' | 'failed'

export interface OptimizerResult {
  readonly optimizerId: string
  readonly status: OptimizerStatus
  /** Wall-clock duration. */
  readonly durationMs: number
  readonly diagnostics: readonly Diagnostic[]
}

/** One accepted change by one optimizer. Sizes are UTF-8 bytes. */
export interface ArtifactChange {
  readonly optimizerId: string
  readonly path: string
  readonly beforeSize: number
  readonly afterSize: number
}

/** `not-written` in `dry-run` mode, and for files after a writer failure. */
export type WriteStatus = 'written' | 'failed' | 'not-written'

/** The combined result of every optimizer for one artifact. */
export interface OptimizedFile {
  readonly path: string
  readonly originalSize: number
  readonly optimizedSize: number
  readonly write: WriteStatus
}

export interface OptimizationResult {
  readonly mode: OptimizationMode
  readonly status: OptimizationStatus
  /** One result per optimizer, in run order. */
  readonly optimizers: readonly OptimizerResult[]
  /** Accepted changes in run order, then path order. Traces every step of a chain. */
  readonly changes: readonly ArtifactChange[]
  /** Changed artifacts in path order, which is also the write order. */
  readonly files: readonly OptimizedFile[]
  /** Pipeline-level diagnostics: skipped artifacts and writer failures. */
  readonly diagnostics: readonly Diagnostic[]
}

export interface RunOptimizationOptions {
  /** Run in this order; each optimizer receives the output of the previous ones. */
  readonly optimizers: readonly Optimizer[]
  readonly build: BuildContext
  readonly config: ResolvedConfig
  /** Required when `config.optimize` is enabled. Never called in `dry-run` mode. */
  readonly writer?: ArtifactWriter
}

const OPTIMIZER_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
// Fails on invalid UTF-8 instead of replacing it, and keeps a byte order mark,
// so decoding and re-encoding returns the original bytes.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return typeof error === 'string' ? error : 'a non-Error value was thrown'
}

function isOptimizableKind(value: unknown): boolean {
  return OPTIMIZABLE_ARTIFACT_KINDS.some((kind) => kind === value)
}

// Re-checks what the types already guarantee, for optimizers written in plain JavaScript.
function validate(options: RunOptimizationOptions): void {
  const problems: string[] = []
  const ids = new Set<string>()
  for (const optimizer of options.optimizers) {
    const fields: Readonly<Record<string, unknown>> = { ...optimizer }
    const { id, safety, artifactKinds } = fields
    const name = `optimizer ${JSON.stringify(id)}`
    if (typeof id !== 'string' || !OPTIMIZER_ID_PATTERN.test(id)) {
      problems.push(`${name}: id must be kebab-case`)
    } else if (ids.has(id)) {
      problems.push(`duplicate optimizer id ${JSON.stringify(id)}`)
    } else {
      ids.add(id)
    }
    if (safety !== 'safe') {
      problems.push(`${name}: only safe optimizers can be run`)
    }
    if (
      !Array.isArray(artifactKinds) ||
      artifactKinds.length === 0 ||
      !artifactKinds.every(isOptimizableKind)
    ) {
      problems.push(
        `${name}: artifactKinds must be a non-empty list of ${OPTIMIZABLE_ARTIFACT_KINDS.join(', ')}`,
      )
    }
    if (typeof fields.optimize !== 'function') {
      problems.push(`${name}: optimize must be a function`)
    }
  }
  if (options.config.optimize && options.writer === undefined) {
    problems.push('a writer is required when optimize is enabled')
  }
  if (problems.length > 0) {
    throw new Error(
      ['Invalid optimization pipeline:', ...problems.map((p) => `  - ${p}`)].join('\n'),
    )
  }
}

function skippedDiagnostic(path: string, reasons: readonly string[]): Diagnostic {
  return {
    level: 'warning',
    code: 'optimization-skipped',
    message: redact(`Skipped "${path}" during optimization: ${reasons.join('; ')}.`, {
      maxLength: 1000,
    }),
    file: path,
  }
}

interface Source {
  readonly artifact: BuildArtifact
  readonly original: string
}

/** Reads the artifacts any optimizer targets, skipping those that must not change. */
async function readSources(
  optimizers: readonly Optimizer[],
  build: BuildContext,
  diagnostics: Diagnostic[],
): Promise<Source[]> {
  const targeted = build.artifacts.filter((artifact) =>
    optimizers.some((optimizer) =>
      (optimizer.artifactKinds as readonly string[]).includes(artifact.kind),
    ),
  )
  if (targeted.length === 0) {
    return []
  }

  const protectedArtifacts = await findProtectedArtifacts(build)
  const sources: Source[] = []
  for (const artifact of targeted) {
    const reasons = protectedArtifacts.get(artifact.path)
    if (reasons !== undefined) {
      diagnostics.push(skippedDiagnostic(artifact.path, reasons))
      continue
    }
    let original: string
    try {
      original = UTF8.decode(await build.readBytes(artifact.path))
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error
      }
      diagnostics.push(skippedDiagnostic(artifact.path, ['it is not valid UTF-8 text']))
      continue
    }
    sources.push({ artifact, original })
  }
  return sources
}

class VerificationError extends Error {}

interface OptimizerRun {
  readonly result: OptimizerResult
  /** Accepted changes, empty when the optimizer failed. */
  readonly changes: readonly ArtifactChange[]
  readonly outputs: ReadonlyMap<string, string>
}

/**
 * Runs one optimizer as a transaction: its changes are staged and returned
 * only if every artifact succeeds, so a failure discards all of them.
 */
async function runOptimizer(
  optimizer: Optimizer,
  sources: readonly Source[],
  current: ReadonlyMap<string, string>,
): Promise<OptimizerRun> {
  const name = JSON.stringify(optimizer.id)
  const changes: ArtifactChange[] = []
  const outputs = new Map<string, string>()
  const start = performance.now()
  let failure: Diagnostic | undefined

  try {
    for (const { artifact } of sources) {
      if (!(optimizer.artifactKinds as readonly string[]).includes(artifact.kind)) {
        continue
      }
      const content = current.get(artifact.path) as string
      // Promise.resolve().then() also turns synchronous throws into rejections.
      const output: unknown = await Promise.resolve().then(() =>
        optimizer.optimize({ artifact, content }),
      )
      if (output === undefined) {
        continue
      }
      if (typeof output !== 'string') {
        throw new Error(`optimize() resolved to ${typeof output} for "${artifact.path}"`)
      }
      const beforeSize = byteLength(content)
      const afterSize = byteLength(output)
      // A change must be a measurable improvement.
      if (afterSize >= beforeSize) {
        continue
      }
      try {
        await Promise.resolve().then(() => optimizer.verify?.({ artifact, content: output }))
      } catch (error) {
        throw new VerificationError(`"${artifact.path}": ${errorMessage(error)}`)
      }
      outputs.set(artifact.path, output)
      changes.push({ optimizerId: optimizer.id, path: artifact.path, beforeSize, afterSize })
    }
  } catch (error) {
    const verification = error instanceof VerificationError
    failure = {
      level: 'warning',
      code: verification ? 'verification-failed' : 'optimizer-failed',
      message: redact(
        verification
          ? `Optimizer ${name} produced invalid output for ${error.message}. ` +
              'All of its changes were discarded.'
          : `Optimizer ${name} failed: ${errorMessage(error)}. All of its changes were discarded.`,
        { maxLength: 1000 },
      ),
    }
  }

  return {
    result: Object.freeze({
      optimizerId: optimizer.id,
      status: failure === undefined ? 'completed' : 'failed',
      durationMs: performance.now() - start,
      diagnostics: Object.freeze(failure === undefined ? [] : [failure]),
    }),
    changes: failure === undefined ? changes : [],
    outputs: failure === undefined ? outputs : new Map(),
  }
}

/**
 * Plans optimizations for a build and, when `optimize` is enabled, applies
 * them through the writer. In `dry-run` mode it only reads the build.
 *
 * Applying changes makes `build` stale. Create a new build context before
 * auditing the optimized output.
 *
 * @throws {Error} listing every problem in the options, e.g. duplicate
 *   optimizer ids or a missing writer. These are programming errors.
 */
export async function runOptimization(
  options: RunOptimizationOptions,
): Promise<OptimizationResult> {
  validate(options)
  const { optimizers, build, config, writer } = options
  const mode: OptimizationMode = config.optimize ? 'apply' : 'dry-run'
  const diagnostics: Diagnostic[] = []

  const sources = await readSources(optimizers, build, diagnostics)
  const current = new Map(sources.map((source) => [source.artifact.path, source.original]))
  const results: OptimizerResult[] = []
  const changes: ArtifactChange[] = []
  // Sequential and in the given order: each optimizer sees the previous output.
  for (const optimizer of optimizers) {
    const run = await runOptimizer(optimizer, sources, current)
    results.push(run.result)
    changes.push(...run.changes)
    for (const [path, output] of run.outputs) {
      current.set(path, output)
    }
  }

  const planned = sources
    .map(({ artifact, original }) => ({
      path: artifact.path,
      original,
      optimized: current.get(artifact.path) as string,
    }))
    .filter((file) => file.optimized !== file.original)
  const writes: WriteStatus[] = planned.map(() => 'not-written')

  let writeFailed = false
  if (mode === 'apply' && writer !== undefined) {
    for (const [index, file] of planned.entries()) {
      try {
        await writer.write(file.path, file.optimized)
        writes[index] = 'written'
      } catch (error) {
        writes[index] = 'failed'
        writeFailed = true
        const written = writes.filter((status) => status === 'written').length
        const remaining = planned.length - index - 1
        diagnostics.push({
          level: 'error',
          code: 'write-failed',
          message: redact(
            `Failed to write "${file.path}": ${errorMessage(error)}. The build output may be ` +
              `partially optimized: ${String(written)} file(s) were written before the ` +
              `failure and ${String(remaining)} were not written.`,
            { maxLength: 1000 },
          ),
          file: file.path,
        })
        break
      }
    }
  }

  let status: OptimizationStatus
  if (writeFailed) {
    status = 'error'
  } else if (results.some((result) => result.status === 'failed')) {
    status = 'partial'
  } else {
    status = 'completed'
  }

  return Object.freeze({
    mode,
    status,
    optimizers: Object.freeze(results),
    changes: Object.freeze(changes.map((change) => Object.freeze(change))),
    files: Object.freeze(
      planned.map((file, index) =>
        Object.freeze({
          path: file.path,
          originalSize: byteLength(file.original),
          optimizedSize: byteLength(file.optimized),
          write: writes[index] as WriteStatus,
        }),
      ),
    ),
    diagnostics: Object.freeze(diagnostics),
  })
}
