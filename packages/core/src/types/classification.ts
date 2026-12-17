/** The four pillars of Framework Shield. Every rule and finding belongs to exactly one. */
export const PILLARS = ['performance', 'hardening', 'fingerprint', 'quality'] as const
export type Pillar = (typeof PILLARS)[number]

/** Impact or risk of a finding, ordered from least to most severe. */
export const SEVERITIES = ['informational', 'low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

/**
 * Highest severity a finding of each pillar may have. Detecting a framework is
 * never critical on its own, so fingerprint findings are capped at `high`.
 */
export const PILLAR_MAX_SEVERITY = {
  performance: 'critical',
  hardening: 'critical',
  fingerprint: 'high',
  quality: 'critical',
} as const satisfies Readonly<Record<Pillar, Severity>>

// Collects the elements of `T` up to and including `Max`, e.g. every severity
// from 'informational' up to 'high'.
type UpTo<T extends readonly unknown[], Max, Seen extends unknown[] = []> = T extends readonly [
  infer Head,
  ...infer Rest,
]
  ? Head extends Max
    ? [...Seen, Head][number]
    : UpTo<Rest, Max, [...Seen, Head]>
  : never

/**
 * Severities allowed for findings and rules of pillar `P`. Distributes over
 * unions, so `SeverityFor<Pillar>` is every severity allowed by any pillar.
 */
export type SeverityFor<P extends Pillar> = P extends Pillar
  ? UpTo<typeof SEVERITIES, (typeof PILLAR_MAX_SEVERITY)[P]>
  : never

/** How certain an analyzer is that a finding is correct. Independent of severity. */
export const CONFIDENCES = ['low', 'medium', 'high'] as const
export type Confidence = (typeof CONFIDENCES)[number]

export interface LevelDefinition {
  readonly summary: string
  readonly criteria: readonly string[]
}

/** Shared definitions so every analyzer assigns severities consistently. */
export const SEVERITY_DEFINITIONS: Readonly<Record<Severity, LevelDefinition>> = {
  critical: {
    summary:
      'Verified exploitable exposure or proven production breakage. Block the deployment. ' +
      'Requires high confidence; never assigned to framework fingerprints.',
    criteria: [
      'A credential, token, or private key is present in the output and matches a known ' +
        'secret format with high confidence.',
      'The output is proven not to run correctly in production, e.g. a referenced ' +
        'entry chunk is missing.',
    ],
  },
  high: {
    summary:
      'A verified high-impact condition that must be fixed before deploying. Requires ' +
      'verification of the deployment, not only the presence of an artifact in the build output.',
    criteria: [
      'Full application source is verified to be publicly retrievable, e.g. through source ' +
        'maps served by the production deployment.',
      'Development-only tooling or a development build is verified to be active in a ' +
        'production deployment.',
    ],
  },
  medium: {
    summary: 'Weakens production posture or performance. Fix in the normal development cycle.',
    criteria: [
      'A configured performance budget is exceeded.',
      'Internal information that is not needed at runtime is exposed, e.g. local file paths.',
      'Source maps or development artifacts are found in the build output, without ' +
        'verification of the deployment.',
    ],
  },
  low: {
    summary: 'Minor improvement with limited impact.',
    criteria: [
      'An optimization opportunity with small measured savings.',
      'An unnecessary framework fingerprint that is safe to reduce.',
    ],
  },
  informational: {
    summary: 'Context only. No action required.',
    criteria: [
      'Detected frameworks, versions, and build statistics.',
      'Fingerprints that are required at runtime and must not be removed.',
    ],
  },
}

/** Shared definitions so every analyzer assigns confidence consistently. */
export const CONFIDENCE_DEFINITIONS: Readonly<Record<Confidence, LevelDefinition>> = {
  high: {
    summary: 'Deterministic match on an unambiguous signal. False positives are not expected.',
    criteria: ['An exact match on a known identifier, structure, or file format.'],
  },
  medium: {
    summary: 'Strong heuristic. False positives are possible but unlikely.',
    criteria: ['Several independent signals agree, or one highly specific pattern matches.'],
  },
  low: {
    summary: 'Weak heuristic. Verify manually before acting.',
    criteria: ['A single generic signal that can also occur without the detected cause.'],
  },
}

function isMember<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

export function isPillar(value: unknown): value is Pillar {
  return isMember(PILLARS, value)
}

export function isSeverity(value: unknown): value is Severity {
  return isMember(SEVERITIES, value)
}

export function isConfidence(value: unknown): value is Confidence {
  return isMember(CONFIDENCES, value)
}

/**
 * Negative when `a` is less severe than `b`, positive when more severe, and 0
 * when equal. Usable as an `Array#sort` comparator (ascending severity).
 */
export function compareSeverity(a: Severity, b: Severity): number {
  return SEVERITIES.indexOf(a) - SEVERITIES.indexOf(b)
}

export function isSeverityAtLeast(value: Severity, threshold: Severity): boolean {
  return compareSeverity(value, threshold) >= 0
}

/**
 * Runtime counterpart of {@link SeverityFor}. Returns a plain boolean rather
 * than a type predicate: with a union of pillars, a predicate would narrow the
 * rejected branch to `never`.
 */
export function isSeverityAllowedFor(pillar: Pillar, severity: Severity): boolean {
  return compareSeverity(severity, PILLAR_MAX_SEVERITY[pillar]) <= 0
}
