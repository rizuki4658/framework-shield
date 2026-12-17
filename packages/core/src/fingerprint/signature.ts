import type { ArtifactKind } from '../build/artifact.js'
import type { Confidence } from '../types/classification.js'
import type { Remediation } from '../types/finding.js'
import type { RuleId, RuleMetadata } from '../types/rule.js'

export type FingerprintRule = Extract<RuleMetadata, { readonly pillar: 'fingerprint' }>

interface FingerprintSignatureBase {
  /** Stable kebab-case id, unique within an analyzer, e.g. `vue-app-global`. Named in finding messages. */
  readonly id: string
  /** Rule reported when the signature matches. Several signatures may share a rule. */
  readonly ruleId: RuleId<'fingerprint'>
  /** One sentence on what a match reveals. Authored text; it must not quote artifact content. */
  readonly description: string
  /** Artifact kinds to search, e.g. `['script']`. */
  readonly artifactKinds: readonly ArtifactKind[]
  /**
   * Case-sensitive literal text. Literal matching keeps scans of large bundles
   * fast and predictable, and cannot cause ReDoS. Occurrences do not overlap.
   */
  readonly pattern: string
  readonly confidence: Confidence
}

/**
 * Data describing one detectable framework signature. The engine knows no
 * framework; catalogs of signatures are registered through
 * `createFingerprintAnalyzer`.
 *
 * A signature the application needs at runtime is reported for awareness
 * only, with an `unsafe` remediation, so it can never be recommended for removal.
 */
export type FingerprintSignature = FingerprintSignatureBase &
  (
    | { readonly runtimeRequired: true; readonly remediation?: never }
    | { readonly runtimeRequired: false; readonly remediation?: Remediation }
  )
