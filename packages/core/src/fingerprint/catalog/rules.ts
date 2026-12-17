import type { RuleId } from '../../types/rule.js'
import type { FingerprintRule, FingerprintSignature } from '../signature.js'
import type { CatalogEntry } from './evidence.js'

/** One rule per signature, so each can be configured and reclassified on its own. */
export function catalogRuleId(entry: CatalogEntry): RuleId<'fingerprint'> {
  return `fingerprint/${entry.id}`
}

export function toRuleMetadata(entry: CatalogEntry): FingerprintRule {
  return {
    id: catalogRuleId(entry),
    pillar: 'fingerprint',
    title: entry.title,
    description: entry.description,
    defaultSeverity: entry.severity.level,
  }
}

/**
 * Only `runtime-required` signatures are marked as needed at runtime, which
 * makes the engine add a "do not remove" remediation. Other categories get no
 * remediation: no entry has evidence that removing it is safe.
 */
export function toFingerprintSignature(entry: CatalogEntry): FingerprintSignature {
  const signature = {
    id: entry.id,
    ruleId: catalogRuleId(entry),
    description: entry.description,
    artifactKinds: entry.artifactKinds,
    pattern: entry.pattern,
    confidence: entry.confidence,
  }
  return entry.classification.category === 'runtime-required'
    ? { ...signature, runtimeRequired: true }
    : { ...signature, runtimeRequired: false }
}
