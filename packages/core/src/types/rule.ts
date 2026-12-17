import { PILLARS } from './classification.js'
import type { Pillar, SeverityFor } from './classification.js'

/** Stable rule identifier: `<pillar>/<kebab-case-name>`, e.g. `hardening/exposed-source-map`. */
export type RuleId<P extends Pillar = Pillar> = `${P}/${string}`

/** Rule id pattern, shared with the configuration JSON Schema. */
export const RULE_ID_PATTERN = `^(?:${PILLARS.join('|')})/[a-z0-9]+(?:-[a-z0-9]+)*$`
const RULE_ID_REGEXP = new RegExp(RULE_ID_PATTERN)

/** Validates a rule id at runtime, e.g. one read from user configuration. */
export function isRuleId(value: unknown): value is RuleId {
  return typeof value === 'string' && RULE_ID_REGEXP.test(value)
}

interface RuleMetadataOf<P extends Pillar> {
  readonly id: RuleId<P>
  readonly pillar: P
  readonly title: string
  readonly description: string
  readonly defaultSeverity: SeverityFor<P>
  readonly docsUrl?: string
}

/** Metadata of a detection rule. Discriminated by `pillar`, which always matches the `id` prefix. */
export type RuleMetadata = { [P in Pillar]: RuleMetadataOf<P> }[Pillar]
