// Fingerprint exposure and budget compliance: categories derived from the
// findings and metrics a report already has. Nothing is analyzed or measured
// here.

import type { BudgetCompression, BudgetLimit, ResolvedConfig } from '../config/config.js'
import { CATALOG_SIGNATURES, catalogRuleId } from '../fingerprint/catalog/catalog.js'
import type { CatalogSignature } from '../fingerprint/catalog/catalog.js'
import { summarizeFrameworks } from '../fingerprint/catalog/summary.js'
import type { FrameworkSummary } from '../fingerprint/catalog/summary.js'
import type { BundleCategory, BundleMetrics } from '../performance/bundle.js'
import type { Confidence } from '../types/classification.js'
import type { ReportAudit } from './report.js'

/** How easily the framework of a build can be recognized from its output. */
export type ExposureLevel = 'none' | 'low' | 'medium' | 'high'

/** A rule whose findings raised the exposure, as evidence for the level. */
export interface ExposureSignal {
  readonly ruleId: string
  readonly level: Exclude<ExposureLevel, 'none'>
  /** Findings of the rule that count as this signal. */
  readonly findings: number
  /** Catalog signatures only: the application needs the signature at runtime. */
  readonly runtimeRequired?: boolean
}

export interface ReportExposure {
  /**
   * The strongest signal found. Without a signal: `none` when the framework
   * fingerprint analyzer completed, otherwise `not-assessed`. `none` means that
   * no signal was found, not that the framework cannot be recognized.
   */
  readonly level: ExposureLevel | 'not-assessed'
  /** Some signal rules were turned off or some signal analyzers did not complete. */
  readonly partial: boolean
  readonly frameworks: readonly Pick<FrameworkSummary, 'framework' | 'confidence' | 'signatures'>[]
  /** Strongest first, then by rule id. */
  readonly signals: readonly ExposureSignal[]
  /** Signal rules turned off in the configuration, sorted. */
  readonly disabledRules: readonly string[]
  /** Analyzers of signal rules that failed or were skipped, sorted. */
  readonly incompleteAnalyzers: readonly string[]
}

export type BudgetScope = BundleCategory | 'all'
export type BudgetStatus = 'within' | 'exceeded' | 'not-measured'

export interface ReportBudgetLimit {
  readonly scope: BudgetScope
  readonly kind: 'total' | 'each'
  /** Bytes. */
  readonly limit: number
  readonly status: BudgetStatus
  /** `total` only: the measured size, in the budget's compression, when known. */
  readonly measured?: number
  /** `each` only, when exceeded: the number of artifacts over the limit. */
  readonly violations?: number
}

export interface ReportBudgets {
  readonly compression: BudgetCompression
  /** `exceeded` when one limit is, otherwise `not-measured` when one is, otherwise `within`. */
  readonly status: BudgetStatus
  /** In the order the budget analyzer checks them. */
  readonly limits: readonly ReportBudgetLimit[]
}

/** The configuration a report reads: rules turned off, and the budgets. */
export type ReportConfig = Pick<ResolvedConfig, 'budgets' | 'rules'>

const LEVELS: readonly ExposureLevel[] = ['none', 'low', 'medium', 'high']

const FINGERPRINT_ANALYZER = 'framework-fingerprint'
const BUDGET_ANALYZER = 'budgets'
const BUDGET_RULE = 'performance/budget-exceeded'

const CONFIDENCE_LEVEL: Readonly<Record<Confidence, Exclude<ExposureLevel, 'none'>>> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
}

const CATALOG: ReadonlyMap<string, CatalogSignature> = new Map(
  CATALOG_SIGNATURES.map((signature) => [catalogRuleId(signature), signature]),
)

/** Hardening rules that reveal the framework, its sources, or its version, and their analyzers. */
const HARDENING_SIGNALS: Readonly<
  Record<string, { readonly analyzerId: string; readonly level: Exclude<ExposureLevel, 'none'> }>
> = {
  'hardening/source-map-policy': { analyzerId: 'source-maps', level: 'high' },
  'hardening/source-map-embedded-source': { analyzerId: 'source-maps', level: 'high' },
  'hardening/vue-development-build': { analyzerId: 'development-artifacts', level: 'high' },
  'hardening/vue-prod-devtools': { analyzerId: 'development-artifacts', level: 'high' },
  'hardening/metadata-license-comment': { analyzerId: 'metadata', level: 'medium' },
  'hardening/metadata-comment': { analyzerId: 'metadata', level: 'low' },
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/** A license comment counts only when it contains a version identifier. */
function hasVersion(finding: ReportAudit['findings'][number]['finding']): boolean {
  return (finding.evidence ?? []).some(
    (item) =>
      item.kind === 'measurement' && item.metric === 'version-identifiers' && item.value > 0,
  )
}

/**
 * The fingerprint exposure of an audit. Levels come from the confidence the
 * analyzer gave a catalog signature, never from a severity the configuration
 * changed, and from a fixed level per hardening rule.
 */
export function assessExposure(audit: ReportAudit, config?: ReportConfig): ReportExposure {
  const counts = new Map<string, ExposureSignal>()
  for (const { finding } of audit.findings) {
    const signature = CATALOG.get(finding.ruleId)
    const hardening = HARDENING_SIGNALS[finding.ruleId]
    let level: ExposureSignal['level'] | undefined
    if (signature !== undefined) {
      level = CONFIDENCE_LEVEL[finding.confidence]
    } else if (
      hardening !== undefined &&
      (finding.ruleId !== 'hardening/metadata-license-comment' || hasVersion(finding))
    ) {
      level = hardening.level
    }
    if (level === undefined) {
      continue
    }
    const previous = counts.get(finding.ruleId)
    counts.set(finding.ruleId, {
      ruleId: finding.ruleId,
      level:
        previous !== undefined && LEVELS.indexOf(previous.level) > LEVELS.indexOf(level)
          ? previous.level
          : level,
      findings: (previous?.findings ?? 0) + 1,
      // The same rule as the catalog analyzer, which marks these signatures runtimeRequired.
      ...(signature === undefined
        ? {}
        : { runtimeRequired: signature.category === 'runtime-required' }),
    })
  }
  const signals = [...counts.values()].sort(
    (a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || compareText(a.ruleId, b.ruleId),
  )

  const status = new Map(audit.analyzers.map((analyzer) => [analyzer.analyzerId, analyzer.status]))
  const signalRules = [...CATALOG.keys(), ...Object.keys(HARDENING_SIGNALS)]
  const rules = (config?.rules ?? {}) as Readonly<Record<string, string | undefined>>
  const disabledRules = signalRules.filter((ruleId) => rules[ruleId] === 'off').sort(compareText)
  const incompleteAnalyzers = [
    FINGERPRINT_ANALYZER,
    ...new Set(Object.values(HARDENING_SIGNALS).map((signal) => signal.analyzerId)),
  ]
    .filter((analyzerId) => status.get(analyzerId) !== 'completed')
    .sort(compareText)

  // A signal that was found always counts, also when another analyzer failed;
  // without one, an incomplete framework fingerprint analyzer leaves it unknown.
  const assessed = status.get(FINGERPRINT_ANALYZER) === 'completed'
  const strongest = signals[0]?.level
  return {
    level: strongest ?? (assessed ? 'none' : 'not-assessed'),
    partial: disabledRules.length > 0 || incompleteAnalyzers.length > 0,
    frameworks: summarizeFrameworks(audit.findings.map(({ finding }) => finding)).map(
      ({ framework, confidence, signatures }) => ({ framework, confidence, signatures }),
    ),
    signals,
    disabledRules,
    incompleteAnalyzers,
  }
}

const SCOPES: readonly ('script' | 'style' | 'html' | 'asset')[] = [
  'script',
  'style',
  'html',
  'asset',
]

/** The total of `scope` in the metrics, in the budget's compression; `undefined` when unknown. */
function metricsTotal(
  metrics: BundleMetrics | undefined,
  scope: BudgetScope,
  compression: BudgetCompression,
): number | undefined {
  const total = scope === 'all' ? metrics?.all : metrics?.categories[scope]
  if (total === undefined) {
    return undefined
  }
  return compression === 'none' ? total.raw : compression === 'gzip' ? total.gzip : total.brotli
}

/** The value of the measurement `metric` of a budget finding, when there is one. */
function measurementOf(audit: ReportAudit, metric: string): number | undefined {
  for (const { finding } of audit.findings) {
    if (finding.ruleId !== BUDGET_RULE) {
      continue
    }
    for (const item of finding.evidence ?? []) {
      if (item.kind === 'measurement' && item.metric === metric) {
        return item.value
      }
    }
  }
  return undefined
}

/**
 * Budget compliance of every configured limit, from the findings of the
 * budget analyzer and the report's metrics. `undefined` without limits.
 */
export function assessBudgets(
  audit: ReportAudit,
  config: ReportConfig,
  metrics: BundleMetrics | undefined,
): ReportBudgets | undefined {
  const { budgets } = config
  const compression = budgets.compression ?? 'gzip'
  const label = compression === 'none' ? 'raw' : compression
  const configured: { scope: BudgetScope; kind: 'total' | 'each'; limit: number }[] = []
  for (const scope of SCOPES) {
    const limit: BudgetLimit | undefined = budgets[scope]
    if (limit?.total !== undefined) configured.push({ scope, kind: 'total', limit: limit.total })
    if (limit?.each !== undefined) configured.push({ scope, kind: 'each', limit: limit.each })
  }
  if (budgets.all?.total !== undefined) {
    configured.push({ scope: 'all', kind: 'total', limit: budgets.all.total })
  }
  if (configured.length === 0) {
    return undefined
  }

  const rules = config.rules as Readonly<Record<string, string | undefined>>
  const measured =
    audit.analyzers.some(
      (analyzer) => analyzer.analyzerId === BUDGET_ANALYZER && analyzer.status === 'completed',
    ) && rules[BUDGET_RULE] !== 'off'

  const limits = configured.map(({ scope, kind, limit }): ReportBudgetLimit => {
    if (!measured) {
      return { scope, kind, limit, status: 'not-measured' }
    }
    if (kind === 'total') {
      const exceeded = measurementOf(audit, `${scope}-total-${label}`)
      const size = exceeded ?? metricsTotal(metrics, scope, compression)
      return {
        scope,
        kind,
        limit,
        status: exceeded === undefined ? 'within' : 'exceeded',
        ...(size === undefined ? {} : { measured: size }),
      }
    }
    const violations = measurementOf(audit, `${scope}-each-violations`)
    return violations === undefined
      ? { scope, kind, limit, status: 'within' }
      : { scope, kind, limit, status: 'exceeded', violations }
  })
  const statuses = limits.map((item) => item.status)
  return {
    compression,
    status: statuses.includes('exceeded')
      ? 'exceeded'
      : statuses.includes('not-measured')
        ? 'not-measured'
        : 'within',
    limits,
  }
}
