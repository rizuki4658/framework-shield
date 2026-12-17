import type { Analyzer } from '../../analysis/analyzer.js'
import { createFingerprintAnalyzer } from '../analyzer.js'
import type { FingerprintRule, FingerprintSignature } from '../signature.js'
import { CATALOG_SIGNATURES, catalogRuleId } from './catalog.js'
import type { CatalogSignature } from './catalog.js'

const FRAMEWORK_FINGERPRINT_ANALYZER_ID = 'framework-fingerprint'

export interface CreateFrameworkFingerprintAnalyzerOptions {
  /**
   * Whether a failure of the analyzer makes the audit incomplete. Default:
   * `false`: fingerprints are informational, so a failure is reported as a
   * warning diagnostic and does not fail the build.
   */
  readonly required?: boolean
}

function toRule(signature: CatalogSignature): FingerprintRule {
  return {
    id: catalogRuleId(signature),
    pillar: 'fingerprint',
    title: signature.title,
    description: signature.description,
    defaultSeverity: signature.severity,
  }
}

/**
 * Only `runtime-required` signatures are marked as needed at runtime, which
 * adds a "do not remove" remediation. Other categories get no remediation:
 * no entry has evidence that removing it is safe.
 */
function toSignature(signature: CatalogSignature): FingerprintSignature {
  const base = {
    id: signature.id,
    ruleId: catalogRuleId(signature),
    description: signature.description,
    artifactKinds: signature.artifactKinds,
    pattern: signature.pattern,
    confidence: signature.confidence,
  }
  return signature.category === 'runtime-required'
    ? { ...base, runtimeRequired: true }
    : { ...base, runtimeRequired: false }
}

/**
 * Creates the analyzer for every signature in `FINGERPRINT_CATALOG`, with one
 * rule per signature (`fingerprint/<id>`).
 */
export function createFrameworkFingerprintAnalyzer(
  options: CreateFrameworkFingerprintAnalyzerOptions = {},
): Analyzer {
  return createFingerprintAnalyzer({
    id: FRAMEWORK_FINGERPRINT_ANALYZER_ID,
    required: options.required ?? false,
    rules: CATALOG_SIGNATURES.map(toRule),
    signatures: CATALOG_SIGNATURES.map(toSignature),
  })
}
