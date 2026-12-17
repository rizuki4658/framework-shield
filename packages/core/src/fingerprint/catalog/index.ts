// Internal until the public catalog API is designed (Phase 3 STEP 6). Every
// entry is verified against the committed fixtures by tests, and its source
// evidence by `pnpm evidence:verify`.
import type { CatalogEntry, NotObservedEntry } from './evidence.js'
import { HTML_NOT_OBSERVED, HTML_SIGNATURES } from './html.js'
import { NUXT_SIGNATURES } from './nuxt.js'
import { VUE_NOT_OBSERVED, VUE_SIGNATURES } from './vue.js'

export type {
  CatalogArtifactKinds,
  CatalogEntry,
  Classification,
  ConfidenceAssessment,
  ConfigurableValue,
  FixtureAbsence,
  FixtureLocation,
  FixtureName,
  FixtureObservation,
  NotObservedEntry,
  SeverityAssessment,
  SignatureCategory,
  SourceEvidence,
  SupportingObservation,
} from './evidence.js'

export const SCRIPT_SIGNATURES: readonly CatalogEntry[] = [...VUE_SIGNATURES, ...NUXT_SIGNATURES]

export { HTML_SIGNATURES }

export const CATALOG: readonly CatalogEntry[] = [...SCRIPT_SIGNATURES, ...HTML_SIGNATURES]

export const NOT_OBSERVED: readonly NotObservedEntry[] = [...VUE_NOT_OBSERVED, ...HTML_NOT_OBSERVED]

export { catalogRuleId, toFingerprintSignature, toRuleMetadata } from './rules.js'
export { summarizeFrameworks } from './summary.js'
export type { FrameworkSummary, FrameworkVersion } from './summary.js'
