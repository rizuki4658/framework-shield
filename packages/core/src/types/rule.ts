import { isPillar } from './classification.js'
import type { Pillar, Severity } from './classification.js'

/** Stable rule identifier: `<pillar>/<kebab-case-name>`, e.g. `hardening/exposed-source-map`. */
export type RuleId<P extends Pillar = Pillar> = `${P}/${string}`

const RULE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Validates a rule id at runtime, e.g. one read from user configuration. */
export function isRuleId(value: unknown): value is RuleId {
  if (typeof value !== 'string') {
    return false
  }
  const separator = value.indexOf('/')
  if (separator === -1) {
    return false
  }
  return isPillar(value.slice(0, separator)) && RULE_NAME_PATTERN.test(value.slice(separator + 1))
}

interface RuleMetadataOf<P extends Pillar> {
  readonly id: RuleId<P>
  readonly pillar: P
  readonly title: string
  readonly description: string
  readonly defaultSeverity: Severity
  readonly docsUrl?: string
}

/** Metadata of a detection rule. Discriminated by `pillar`, which always matches the `id` prefix. */
export type RuleMetadata = { [P in Pillar]: RuleMetadataOf<P> }[Pillar]
