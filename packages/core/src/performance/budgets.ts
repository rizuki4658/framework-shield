import type { Analyzer, AnalyzerContext } from '../analysis/analyzer.js'
import type { BudgetLimit, Budgets } from '../config/config.js'
import type { Evidence, Finding } from '../types/finding.js'
import type { RuleMetadata } from '../types/rule.js'
import { measureBundle } from './bundle.js'
import type { BundleMeasurement, CategoryTotal, MeasuredArtifact } from './bundle.js'

const BUDGET_ANALYZER_ID = 'budgets'
const MAX_EXAMPLES = 5

const RULE = {
  id: 'performance/budget-exceeded',
  pillar: 'performance',
  title: 'Performance budget exceeded',
  description: 'The build output is larger than a configured performance budget.',
  defaultSeverity: 'medium',
} as const satisfies RuleMetadata

const CATEGORIES = ['script', 'style', 'html', 'asset'] as const

export interface CreateBudgetAnalyzerOptions {
  /**
   * Whether a failure of the analyzer makes the audit incomplete. Default:
   * `true`: budgets are checks the user configured explicitly.
   */
  readonly required?: boolean
}

function hasLimits(budgets: Budgets): boolean {
  return (
    CATEGORIES.some((c) => budgets[c]?.total !== undefined || budgets[c]?.each !== undefined) ||
    budgets.all?.total !== undefined
  )
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

function finding(message: string, evidence: readonly Evidence[]): Finding {
  return {
    ruleId: RULE.id,
    pillar: 'performance',
    severity: RULE.defaultSeverity,
    confidence: 'high',
    message,
    evidence,
  }
}

function label(measurement: BundleMeasurement): string {
  return measurement.compression === 'none' ? 'raw' : measurement.compression
}

function sizeOf(item: MeasuredArtifact | CategoryTotal, measurement: BundleMeasurement): number {
  return measurement.compression === 'none' ? item.raw : (item.compressed ?? item.raw)
}

function totalFinding(
  scope: string,
  total: CategoryTotal,
  limit: number,
  measurement: BundleMeasurement,
): Finding | undefined {
  const size = sizeOf(total, measurement)
  if (size <= limit) {
    return undefined
  }
  const name = `${scope}-total-${label(measurement)}`
  return finding(
    `The ${label(measurement)} size of ${scope === 'all' ? 'all artifacts' : `all ${scope} artifacts`} ` +
      `is ${String(size)} bytes, over the budget of ${String(limit)} bytes ` +
      `(${String(total.artifacts)} artifact${total.artifacts === 1 ? '' : 's'}).`,
    [{ kind: 'measurement', metric: name, value: size, unit: 'bytes', limit }],
  )
}

function eachFinding(
  category: string,
  limit: number,
  measurement: BundleMeasurement,
): Finding | undefined {
  const violations = measurement.artifacts
    .filter((artifact) => artifact.category === category && sizeOf(artifact, measurement) > limit)
    .sort((a, b) => sizeOf(b, measurement) - sizeOf(a, measurement) || compareText(a.path, b.path))
  if (violations.length === 0) {
    return undefined
  }
  const examples = violations.slice(0, MAX_EXAMPLES)
  return finding(
    `${String(violations.length)} ${category} artifact${violations.length === 1 ? ' is' : 's are'} ` +
      `over the per-artifact budget of ${String(limit)} ${label(measurement)} bytes` +
      (violations.length > examples.length
        ? `; the ${String(examples.length)} largest are listed.`
        : '.'),
    [
      {
        kind: 'measurement',
        metric: `${category}-each-violations`,
        value: violations.length,
        unit: 'count',
      },
      ...examples.flatMap((artifact): Evidence[] => [
        { kind: 'artifact', path: artifact.path },
        {
          kind: 'measurement',
          metric: `${category}-each-${label(measurement)}`,
          value: sizeOf(artifact, measurement),
          unit: 'bytes',
          limit,
        },
      ]),
    ],
  )
}

async function analyze({ build, config }: AnalyzerContext) {
  const { budgets } = config
  // Without limits nothing is measured, so no artifact is read.
  if (!hasLimits(budgets)) {
    return { findings: [] }
  }
  const measurement = await measureBundle(build, { compression: budgets.compression ?? 'gzip' })

  const findings: Finding[] = []
  for (const category of CATEGORIES) {
    const limit: BudgetLimit | undefined = budgets[category]
    if (limit?.total !== undefined) {
      const result = totalFinding(
        category,
        measurement.categories[category],
        limit.total,
        measurement,
      )
      if (result !== undefined) {
        findings.push(result)
      }
    }
    if (limit?.each !== undefined) {
      const result = eachFinding(category, limit.each, measurement)
      if (result !== undefined) {
        findings.push(result)
      }
    }
  }
  if (budgets.all?.total !== undefined) {
    const result = totalFinding('all', measurement.all, budgets.all.total, measurement)
    if (result !== undefined) {
      findings.push(result)
    }
  }
  return { findings }
}

/**
 * Creates the performance analyzer that checks the configured `budgets`.
 * A size equal to a limit is within the budget.
 */
export function createBudgetAnalyzer(options: CreateBudgetAnalyzerOptions = {}): Analyzer {
  return Object.freeze({
    id: BUDGET_ANALYZER_ID,
    required: options.required ?? true,
    rules: Object.freeze([RULE]),
    analyze,
  })
}
