// Evidence for FINGERPRINT_CATALOG. Kept in the tests, not in the published
// package; tests verify it against the catalog, the fixtures, and (with
// `pnpm evidence:verify`) the framework sources.
import type { EvidenceRecord, NotObservedEntry } from './evidence.js'
import { HTML_NOT_OBSERVED, HTML_SIGNATURES } from './html.js'
import { NUXT_SIGNATURES } from './nuxt.js'
import { VUE_NOT_OBSERVED, VUE_SIGNATURES } from './vue.js'

export type {
  CatalogArtifactKinds,
  Classification,
  EvidenceRecord,
  FixtureLocation,
  FixtureName,
  NotObservedEntry,
  SourceEvidence,
} from './evidence.js'

/** In catalog order. */
export const EVIDENCE: readonly EvidenceRecord[] = [
  ...VUE_SIGNATURES,
  ...NUXT_SIGNATURES,
  ...HTML_SIGNATURES,
]

export const NOT_OBSERVED: readonly NotObservedEntry[] = [...VUE_NOT_OBSERVED, ...HTML_NOT_OBSERVED]
