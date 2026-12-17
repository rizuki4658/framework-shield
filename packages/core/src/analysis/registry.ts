import { isSeverity, isSeverityAllowedFor } from '../types/classification.js'
import { isRuleId } from '../types/rule.js'
import type { RuleMetadata } from '../types/rule.js'
import type { Analyzer } from './analyzer.js'

/**
 * The analyzers one adapter (Vite, Nuxt, or the CLI) runs. Each adapter builds
 * its own registry, so a rule may be known to one adapter and not to another.
 */
export interface AnalyzerRegistry {
  /** Registered analyzers in registration order, which is also the report order. */
  readonly analyzers: readonly Analyzer[]
  /** Rules of every registered analyzer, in registration order. */
  readonly rules: readonly RuleMetadata[]
  getRule(id: string): RuleMetadata | undefined
}

const ANALYZER_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// Re-checks what the types already guarantee, for analyzers written in plain JavaScript.
function ruleMetadataProblem(rule: RuleMetadata): string | undefined {
  if (!isRuleId(rule.id)) {
    return `invalid rule id ${JSON.stringify(rule.id)}`
  }
  if (!rule.id.startsWith(`${rule.pillar}/`)) {
    return `rule "${rule.id}" does not match its pillar ${JSON.stringify(rule.pillar)}`
  }
  if (
    !isSeverity(rule.defaultSeverity) ||
    !isSeverityAllowedFor(rule.pillar, rule.defaultSeverity)
  ) {
    return `rule "${rule.id}" has an invalid default severity ${JSON.stringify(rule.defaultSeverity)}`
  }
  return undefined
}

/**
 * Creates an immutable registry from a list of analyzers.
 *
 * @throws {Error} listing every problem, e.g. duplicate analyzer or rule ids.
 *   These are programming errors, so they fail at initialization.
 */
export function createAnalyzerRegistry(analyzers: readonly Analyzer[]): AnalyzerRegistry {
  const problems: string[] = []
  const analyzerIds = new Set<string>()
  const rulesById = new Map<string, RuleMetadata>()

  for (const analyzer of analyzers) {
    const name = JSON.stringify(analyzer.id)
    if (!ANALYZER_ID_PATTERN.test(analyzer.id)) {
      problems.push(`analyzer id ${name} must be kebab-case`)
    }
    if (analyzerIds.has(analyzer.id)) {
      problems.push(`duplicate analyzer id ${name}`)
    }
    analyzerIds.add(analyzer.id)
    if (analyzer.rules.length === 0) {
      problems.push(`analyzer ${name} declares no rules`)
    }

    for (const rule of analyzer.rules) {
      const problem = ruleMetadataProblem(rule)
      if (problem !== undefined) {
        problems.push(`analyzer ${name}: ${problem}`)
      } else if (rulesById.has(rule.id)) {
        problems.push(`analyzer ${name}: duplicate rule id "${rule.id}"`)
      } else {
        rulesById.set(rule.id, rule)
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(['Invalid analyzer registry:', ...problems.map((p) => `  - ${p}`)].join('\n'))
  }

  return Object.freeze({
    analyzers: Object.freeze([...analyzers]),
    rules: Object.freeze([...rulesById.values()]),
    getRule: (id: string) => rulesById.get(id),
  })
}
