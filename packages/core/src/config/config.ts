import { SEVERITIES } from '../types/classification.js'
import type { Pillar, Severity, SeverityFor } from '../types/classification.js'
import type { RuleId } from '../types/rule.js'

/**
 * How the audit treats source maps in the build output. The policy is only
 * checked; Framework Shield never changes the build configuration.
 *
 * - `hidden` (default): `.map` files may exist, but no artifact may reference
 *   them through a `sourceMappingURL` comment. This suits error-monitoring
 *   uploads. It is not a protection on its own: deployed `.map` files can
 *   still be downloaded by anyone who guesses the URL.
 * - `forbid`: no `.map` file may exist in the output.
 * - `allow`: source maps are allowed; their presence is still reported.
 */
export const SOURCE_MAP_POLICIES = ['hidden', 'forbid', 'allow'] as const
export type SourceMapPolicy = (typeof SOURCE_MAP_POLICIES)[number]

/** Lowest severity that fails the build or the CLI exit code, or `never` to only report. */
export const FAIL_ON_VALUES = [...SEVERITIES, 'never'] as const
export type FailOn = Severity | 'never'

/** Size that budget limits apply to: raw bytes, or the gzip or Brotli compressed size. */
export const BUDGET_COMPRESSIONS = ['none', 'gzip', 'brotli'] as const
export type BudgetCompression = (typeof BUDGET_COMPRESSIONS)[number]

/** Size limits in bytes (positive integers) for one artifact category. */
export interface BudgetLimit {
  /** The sum of every artifact in the category. */
  readonly total?: number
  /** Every single artifact in the category. */
  readonly each?: number
}

/**
 * Performance budgets per artifact category. Categories are mutually
 * exclusive, and source maps are never counted. Nothing is checked unless a
 * limit is set.
 */
export interface Budgets {
  /** Default: `'gzip'`. */
  readonly compression?: BudgetCompression
  readonly script?: BudgetLimit
  readonly style?: BudgetLimit
  readonly html?: BudgetLimit
  readonly asset?: BudgetLimit
  /** Every artifact except source maps, each counted once. */
  readonly all?: { readonly total?: number }
}

/** Turns a rule off or overrides its severity. Fingerprint rules cannot be `critical`. */
export type RuleSetting<P extends Pillar = Pillar> = 'off' | SeverityFor<P>

export type RuleOverrides = { readonly [P in Pillar as RuleId<P>]?: RuleSetting<P> }

/** User-facing configuration. Every option is optional; see {@link DEFAULT_CONFIG}. */
export interface FrameworkShieldConfig {
  /** Run analyzers and report findings. Default: `true`. */
  readonly audit?: boolean
  /**
   * Write optimizations to the build output. When disabled, optimizations run
   * as a dry run that only reports them. Opt-in. Default: `false`.
   */
  readonly optimize?: boolean
  /**
   * Source map policy for the audit. Enforced by the source map analyzer
   * (`createSourceMapAnalyzer`). Default: `'hidden'`.
   */
  readonly sourceMaps?: SourceMapPolicy
  /** Lowest severity that fails the build. Default: `'critical'`. */
  readonly failOn?: FailOn
  /** Per-rule overrides keyed by rule id. Default: `{}`. */
  readonly rules?: RuleOverrides
  /** Performance budgets, checked by the budget analyzer. Default: `{}` (none). */
  readonly budgets?: Budgets
}

/** Configuration with every option filled in. Produced by `resolveConfig`. */
export type ResolvedConfig = Required<FrameworkShieldConfig>

export const DEFAULT_CONFIG: ResolvedConfig = Object.freeze({
  audit: true,
  optimize: false,
  sourceMaps: 'hidden',
  failOn: 'critical',
  rules: Object.freeze({}),
  budgets: Object.freeze({}),
})

/** Identity function that provides type checking and editor completion for config files. */
export function defineConfig(config: FrameworkShieldConfig): FrameworkShieldConfig {
  return config
}
