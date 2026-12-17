import type { Confidence } from '../../types/classification.js'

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

/** Where a signature was found in a fixture's `output/` directory. */
export interface FixtureObservation {
  readonly fixture: FixtureName
  /** Artifact path relative to the fixture output, as `createBuildContext` reports it. */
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
 * Why an entry has its confidence. A namespaced identifier is one indicator,
 * never proof on its own. The formal criteria are defined in Phase 3 STEP 5;
 * until then every assessment is provisional.
 */
export interface ConfidenceAssessment {
  readonly status: 'provisional'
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
 * A literal signature with its evidence. Every fixture is listed either in
 * `observed` or in `notObserved`, and tests verify both against the fixtures.
 *
 * Rule, severity, category, and `runtimeRequired` are not decided here; see
 * Phase 3 STEP 5.
 */
export interface CatalogEntry {
  /** Stable kebab-case id. */
  readonly id: string
  readonly framework: 'vue' | 'nuxt'
  /** The package and module the signature comes from, e.g. `@vue/runtime-core`. */
  readonly origin: string
  readonly artifactKinds: readonly ['script']
  readonly pattern: string
  /** How certain a match identifies the framework; see `confidenceAssessment`. */
  readonly confidence: Confidence
  readonly confidenceAssessment: ConfidenceAssessment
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
  readonly framework: 'vue' | 'nuxt'
  readonly source: readonly SourceEvidence[]
  /** Why it is absent from the fixtures, backed by the source evidence. */
  readonly reason: string
}
