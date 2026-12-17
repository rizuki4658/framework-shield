// Internal until the public catalog API is designed (Phase 3 STEP 6). Every
// entry is verified against the committed fixtures by tests, and its source
// evidence by `pnpm evidence:verify`.
import type { CatalogEntry, NotObservedEntry } from './evidence.js'
import { NUXT_SIGNATURES } from './nuxt.js'
import { VUE_NOT_OBSERVED, VUE_SIGNATURES } from './vue.js'

export type {
  CatalogEntry,
  FixtureAbsence,
  FixtureName,
  FixtureObservation,
  NotObservedEntry,
  SourceEvidence,
} from './evidence.js'

export const SCRIPT_SIGNATURES: readonly CatalogEntry[] = [...VUE_SIGNATURES, ...NUXT_SIGNATURES]

export const NOT_OBSERVED: readonly NotObservedEntry[] = VUE_NOT_OBSERVED
