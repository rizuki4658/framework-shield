import type { BuildArtifact } from '../build/artifact.js'

/**
 * Artifact kinds an optimizer may change. Optimizers work on UTF-8 text, so
 * binary kinds are excluded: decoding and re-encoding them would corrupt them.
 */
export const OPTIMIZABLE_ARTIFACT_KINDS = ['script', 'style', 'html'] as const
export type OptimizableArtifactKind = (typeof OPTIMIZABLE_ARTIFACT_KINDS)[number]

export interface OptimizerInput {
  readonly artifact: BuildArtifact
  /** Current content: the original, or the output of the previous optimizer. */
  readonly content: string
}

/**
 * Proposes changes to build artifacts. Optimizers never write files; the
 * pipeline measures, verifies, and applies their output.
 */
export interface Optimizer {
  /** Stable kebab-case id, unique within a pipeline, e.g. `minify-css`. */
  readonly id: string
  /**
   * Only `safe` optimizers exist: changes that cannot alter application
   * behavior. Changes that need review are reported by analyzers instead.
   */
  readonly safety: 'safe'
  readonly artifactKinds: readonly OptimizableArtifactKind[]
  /** Resolves to the new content, or `undefined` to leave the artifact unchanged. */
  optimize(input: OptimizerInput): Promise<string | undefined>
  /**
   * Optional proof that the new content is still valid, e.g. that it still
   * parses. Rejects when it is not; the rejection message is reported.
   */
  verify?(output: OptimizerInput): Promise<void>
}
