import { CONFIDENCES } from '../../types/classification.js'
import type { Confidence } from '../../types/classification.js'
import type { CatalogEntry } from './evidence.js'
import { catalogRuleId } from './rules.js'

/**
 * Whether a framework version was identified. No catalogued signature proves a
 * version yet, so it is always `not-identified`; a version is never guessed.
 */
export type FrameworkVersion = { readonly status: 'not-identified'; readonly reason: string }

/** A framework detected through catalogued signatures. Internal until STEP 6. */
export interface FrameworkSummary {
  readonly framework: CatalogEntry['framework']
  /** The highest confidence among the matched signatures. Matches do not add up. */
  readonly confidence: Confidence
  /** Ids of the matched signatures, sorted. */
  readonly signatures: readonly string[]
  readonly version: FrameworkVersion
}

const VERSION_NOT_IDENTIFIED: FrameworkVersion = {
  status: 'not-identified',
  reason: 'No catalogued signature identifies a framework version.',
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/**
 * Summarizes which frameworks the findings of catalog signatures reveal.
 * Only the rule id of each finding is used; findings of other rules are
 * ignored. A framework is listed only when at least one of its signatures
 * matched.
 */
export function summarizeFrameworks(
  findings: readonly { readonly ruleId: string }[],
  catalog: readonly CatalogEntry[],
): FrameworkSummary[] {
  const byRuleId = new Map<string, CatalogEntry>(
    catalog.map((entry) => [catalogRuleId(entry), entry]),
  )
  const matched = new Map<CatalogEntry['framework'], CatalogEntry[]>()
  for (const finding of findings) {
    const entry = byRuleId.get(finding.ruleId)
    if (entry !== undefined) {
      const entries = matched.get(entry.framework) ?? []
      if (!entries.includes(entry)) {
        entries.push(entry)
      }
      matched.set(entry.framework, entries)
    }
  }

  return [...matched]
    .sort(([a], [b]) => compareText(a, b))
    .map(([framework, entries]) => ({
      framework,
      confidence: entries.reduce<Confidence>(
        (highest, entry) =>
          CONFIDENCES.indexOf(entry.confidence) > CONFIDENCES.indexOf(highest)
            ? entry.confidence
            : highest,
        'low',
      ),
      signatures: entries.map((entry) => entry.id).sort(compareText),
      version: VERSION_NOT_IDENTIFIED,
    }))
}
