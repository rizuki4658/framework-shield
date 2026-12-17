import type { Confidence, SeverityFor } from '@framework-shield/core'

/** Committed production fixtures in `tests/fingerprint/fixtures`; see docs/fixtures.md. */
export type FixtureName = 'vue-standalone' | 'vite-spa' | 'nuxt-ssr' | 'nuxt-generate'

/** A line of framework source code that puts the signature into production builds. */
export interface SourceEvidence {
  /** GitHub repository, e.g. `vuejs/core`. */
  readonly repository: string
  /** Git tag that was inspected, e.g. `v3.5.47`. */
  readonly ref: string
  readonly path: string
  /** 1-based. */
  readonly line: number
  /** Text that occurs on `line`, verified against the repository. */
  readonly excerpt: string
  /** Why this code reaches production builds. */
  readonly explanation: string
}

/**
 * - `output`: the build output, which every audit can scan.
 * - `rendered`: HTML responses captured from the built server (`nuxt-ssr`
 *   only). They are not build files: a scan of the build output alone never
 *   sees them.
 */
export type FixtureLocation = 'output' | 'rendered'

/** Where a signature was found in a fixture. */
export interface FixtureObservation {
  readonly fixture: FixtureName
  readonly location: FixtureLocation
  /** Path relative to the location, as `createBuildContext` reports it. */
  readonly file: string
  readonly occurrences: number
}

/** A fixture whose scanned artifacts do not contain the signature. */
export interface FixtureAbsence {
  readonly fixture: FixtureName
  /** Why it is absent, backed by the source evidence. */
  readonly reason: string
}

/**
 * Why an entry has its confidence: how strongly the evidence attributes the
 * signature to the framework.
 *
 * - `high`: source and production build evidence exist, the origin is
 *   specific to the framework, and the observations are consistent with the
 *   inspected source.
 * - `medium`: the evidence supports the attribution, but the literal is not
 *   fully unique, may also come from application or dependency code, or the
 *   link between source and build is limited.
 * - `low`: the attribution is weak, the literal is generic, or the evidence
 *   does not establish its origin and context.
 *
 * A namespace or naming pattern alone never makes an entry `high`, and
 * confidence never states that a signature is safe to remove.
 */
export interface ConfidenceAssessment {
  readonly status: 'assessed'
  /** How distinctive the literal is. */
  readonly uniqueness: string
  /** How directly the source evidence ties it to the framework. */
  readonly attribution: string
  /** Whether it is specific to production builds, or present in all builds. */
  readonly productionContext: string
  /** Application code, dependencies, or tools that may also contain it. */
  readonly otherOrigins: string
}

/**
 * The technical role of a signature:
 *
 * - `runtime-required`: needed by runtime or hydration behavior in the tested
 *   configuration.
 * - `build-removable`: removable through supported configuration or build
 *   process without breaking functionality. Requires functional evidence,
 *   which Phase 3 cannot produce, so no entry uses it yet.
 * - `development-residual`: a development artifact that is proven to remain
 *   in a production build.
 * - `unclassified`: catalogued with enough evidence to be a fingerprint, but
 *   not enough to establish one of the categories above. Not an error.
 */
export type SignatureCategory =
  'runtime-required' | 'build-removable' | 'development-residual' | 'unclassified'

/** Build evidence for a classification claim: a related literal in the fixtures. */
export interface SupportingObservation {
  readonly pattern: string
  readonly artifactKinds: CatalogArtifactKinds
  readonly observed: readonly FixtureObservation[]
}

export type Classification =
  | {
      readonly category: 'unclassified'
      /** Why no category can be established yet. */
      readonly rationale: string
    }
  | {
      readonly category: Exclude<SignatureCategory, 'unclassified'>
      readonly rationale: string
      /** The code that makes the category true. At least one entry. */
      readonly source: readonly [SourceEvidence, ...SourceEvidence[]]
      /** Fixture observations that support the claim, verified by tests. */
      readonly build?: SupportingObservation
    }

/**
 * Severity is independent of category and confidence. Framework fingerprints
 * default to `informational`; a higher severity needs a concrete security or
 * operational impact with its own evidence.
 */
export interface SeverityAssessment {
  readonly level: SeverityFor<'fingerprint'>
  readonly rationale: string
}

/** A configuration option that changes or removes the signature. */
export interface ConfigurableValue {
  /** Option path, e.g. `app.rootId`. */
  readonly option: string
  /** The default value the fixtures use. */
  readonly defaultValue: string
}

/** Artifact kinds the catalog searches. */
export type CatalogArtifactKinds = readonly ['script'] | readonly ['html']

/**
 * The evidence for one entry of FINGERPRINT_CATALOG, with the claims it
 * supports (pattern, category, confidence, severity). Tests check that the
 * claims match the published catalog and the fixtures. Every fixture is
 * listed either in `observed` or in `notObserved`.
 *
 * Category, confidence, and severity are independent assessments.
 */
export interface EvidenceRecord {
  /** Stable kebab-case id. The rule id is `fingerprint/<id>`, one rule per signature. */
  readonly id: string
  /** Short rule title. */
  readonly title: string
  readonly framework: 'vue' | 'nuxt'
  /** The package and module the signature comes from, e.g. `@vue/runtime-core`. */
  readonly origin: string
  readonly artifactKinds: CatalogArtifactKinds
  readonly pattern: string
  /**
   * Present when the signature comes from a configurable default; the option
   * is part of the source evidence.
   */
  readonly configurable?: ConfigurableValue
  /** How certain a match identifies the framework; see `confidenceAssessment`. */
  readonly confidence: Confidence
  readonly confidenceAssessment: ConfidenceAssessment
  readonly classification: Classification
  readonly severity: SeverityAssessment
  /** What a match reveals. */
  readonly description: string
  readonly source: readonly SourceEvidence[]
  readonly observed: readonly FixtureObservation[]
  readonly notObserved: readonly FixtureAbsence[]
  readonly limitations: readonly string[]
}

/**
 * A literal that was looked for and not found in any fixture. Recorded so the
 * result is not repeated as a guess, and only claimed for the fixtures listed.
 */
export interface NotObservedEntry {
  readonly pattern: string
  /** The artifacts that were searched, in every fixture location. */
  readonly artifactKinds: CatalogArtifactKinds
  readonly framework: 'vue' | 'nuxt'
  readonly source: readonly SourceEvidence[]
  /** Why it is absent from the fixtures, backed by the source evidence. */
  readonly reason: string
}
