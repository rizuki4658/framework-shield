/** The four pillars of Framework Shield. Every rule and finding belongs to exactly one. */
export const PILLARS = ['performance', 'hardening', 'fingerprint', 'quality'] as const
export type Pillar = (typeof PILLARS)[number]

/** Impact or risk of a finding, ordered from least to most severe. */
export const SEVERITIES = ['informational', 'low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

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
    summary: 'Exploitable exposure or production breakage. Block the deployment.',
    criteria: [
      'Credentials, tokens, or private keys that grant access are present in the output.',
      'The output cannot run correctly in production.',
    ],
  },
  high: {
    summary: 'Serious exposure or risk that must be fixed before deploying.',
    criteria: [
      'Full application source is publicly retrievable, e.g. through served source maps.',
      'Development-only tooling or development builds are active in production.',
    ],
  },
  medium: {
    summary: 'Weakens production posture or performance. Fix in the normal development cycle.',
    criteria: [
      'A configured performance budget is exceeded.',
      'Internal information that is not needed at runtime is exposed, e.g. local file paths.',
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
