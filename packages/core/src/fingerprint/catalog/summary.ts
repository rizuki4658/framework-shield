import { CONFIDENCES } from '../../types/classification.js'
import type { Confidence } from '../../types/classification.js'
import { CATALOG_SIGNATURES, catalogRuleId } from './catalog.js'
import type { CatalogSignature } from './catalog.js'

/** A framework detected through catalogued signatures. */
export interface FrameworkSummary {
  readonly framework: CatalogSignature['framework']
  /** The highest confidence among the matched signatures. Matches do not add up. */
  readonly confidence: Confidence
  /** Ids of the matched signatures, sorted. */
  readonly signatures: readonly string[]
  /**
   * No catalogued signature proves a framework version, so it is always
   * `not-identified`. A version is never guessed.
   */
  readonly version: { readonly status: 'not-identified'; readonly reason: string }
}

const VERSION_NOT_IDENTIFIED = Object.freeze({
  status: 'not-identified',
  reason: 'No catalogued signature identifies a framework version.',
} as const)

const signaturesByRuleId: ReadonlyMap<string, CatalogSignature> = new Map(
  CATALOG_SIGNATURES.map((signature) => [catalogRuleId(signature), signature]),
)

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/**
 * Summarizes which frameworks the findings of `FINGERPRINT_CATALOG` rules
 * reveal, e.g. `result.findings.map((f) => f.finding)` of an audit. Only the
 * rule id of each finding is used; findings of other rules are ignored. A
 * framework is listed only when at least one of its signatures matched.
 */
export function summarizeFrameworks(
  findings: readonly { readonly ruleId: string }[],
): FrameworkSummary[] {
  const matched = new Map<CatalogSignature['framework'], CatalogSignature[]>()
  for (const finding of findings) {
    const signature = signaturesByRuleId.get(finding.ruleId)
    if (signature !== undefined) {
      const signatures = matched.get(signature.framework) ?? []
      if (!signatures.includes(signature)) {
        signatures.push(signature)
      }
      matched.set(signature.framework, signatures)
    }
  }

  return [...matched]
    .sort(([a], [b]) => compareText(a, b))
    .map(([framework, signatures]) =>
      Object.freeze({
        framework,
        confidence: signatures.reduce<Confidence>(
          (highest, signature) =>
            CONFIDENCES.indexOf(signature.confidence) > CONFIDENCES.indexOf(highest)
              ? signature.confidence
              : highest,
          'low',
        ),
        signatures: Object.freeze(signatures.map((signature) => signature.id).sort(compareText)),
        version: VERSION_NOT_IDENTIFIED,
      }),
    )
}
