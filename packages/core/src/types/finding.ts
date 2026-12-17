import type { Confidence, Pillar, Severity, SeverityFor } from './classification.js'
import type { RedactedText } from './redaction.js'
import type { RuleId } from './rule.js'

export interface SourceLocation {
  /** POSIX path relative to the build output root, e.g. `assets/index-a1b2.js`. */
  readonly file: string
  /** 1-based. */
  readonly line?: number
  /** 1-based. */
  readonly column?: number
}

/**
 * - `safe`: cannot change application behavior. Eligible for automatic application.
 * - `review`: may change behavior in some setups. Reported, never applied automatically.
 * - `unsafe`: likely to break the application. Reported for context only.
 */
export const REMEDIATION_SAFETIES = ['safe', 'review', 'unsafe'] as const
export type RemediationSafety = (typeof REMEDIATION_SAFETIES)[number]

export interface Remediation {
  readonly summary: string
  readonly safety: RemediationSafety
  readonly docsUrl?: string
}

/** A redacted excerpt of an artifact. */
export interface SnippetEvidence {
  readonly kind: 'snippet'
  readonly text: RedactedText
  readonly location?: SourceLocation
}

export const MEASUREMENT_UNITS = ['bytes', 'milliseconds', 'count', 'percent'] as const
export type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number]

/** A measured value, optionally compared against a configured limit. */
export interface MeasurementEvidence {
  readonly kind: 'measurement'
  readonly metric: string
  readonly value: number
  readonly unit: MeasurementUnit
  readonly limit?: number
}

/** The presence of an artifact is itself the evidence, e.g. a served source map. */
export interface ArtifactEvidence {
  readonly kind: 'artifact'
  /** Same format as `SourceLocation.file`. */
  readonly path: string
}

/** Supporting proof for a finding. Discriminated by `kind`. */
export type Evidence = SnippetEvidence | MeasurementEvidence | ArtifactEvidence

interface FindingBase<P extends Pillar> {
  readonly ruleId: RuleId<P>
  readonly pillar: P
  /** Authored by the analyzer. Must not contain artifact content; put that in `evidence`. */
  readonly message: string
  readonly location?: SourceLocation
  readonly evidence?: readonly Evidence[]
  readonly remediation?: Remediation
}

// `critical` requires `high` confidence. Fingerprint findings are never
// `critical` at all; see `PILLAR_MAX_SEVERITY`.
type SeverityAndConfidence<S extends Severity> =
  | { readonly severity: Exclude<S, 'critical'>; readonly confidence: Confidence }
  | ('critical' extends S ? { readonly severity: 'critical'; readonly confidence: 'high' } : never)

type FindingOf<P extends Pillar> = FindingBase<P> & SeverityAndConfidence<SeverityFor<P>>

/**
 * A single result produced by an analyzer. Discriminated by `pillar`, which
 * always matches the `ruleId` prefix. User configuration never changes it;
 * see `AuditFinding` for the severity after overrides.
 */
export type Finding = { [P in Pillar]: FindingOf<P> }[Pillar]

export const DIAGNOSTIC_LEVELS = ['warning', 'error'] as const
export type DiagnosticLevel = (typeof DIAGNOSTIC_LEVELS)[number]

/** A problem in the analysis process itself, e.g. a file that could not be parsed. */
export interface Diagnostic {
  readonly level: DiagnosticLevel
  /** Stable kebab-case code, e.g. `parse-error`. */
  readonly code: string
  /** Redacted because it often wraps third-party error messages that may quote artifact content. */
  readonly message: RedactedText
  /** Same format as `SourceLocation.file`. */
  readonly file?: string
}
