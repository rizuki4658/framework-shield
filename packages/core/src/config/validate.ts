import {
  isSeverity,
  isSeverityAllowedFor,
  PILLAR_MAX_SEVERITY,
  PILLARS,
  SEVERITIES,
} from '../types/classification.js'
import type { Pillar } from '../types/classification.js'
import { redact } from '../types/redaction.js'
import { isRuleId } from '../types/rule.js'
import { suggest } from '../utils/suggest.js'
import {
  BUDGET_COMPRESSIONS,
  DEFAULT_CONFIG,
  FAIL_ON_VALUES,
  SOURCE_MAP_POLICIES,
} from './config.js'
import type {
  BudgetCompression,
  Budgets,
  FailOn,
  ResolvedConfig,
  RuleOverrides,
  SourceMapPolicy,
} from './config.js'

export interface ConfigIssue {
  /** Location of the problem, e.g. `sourceMaps` or `rules["hardening/x"]`. */
  readonly path: string
  readonly message: string
}

export type ConfigValidationResult =
  | { readonly ok: true; readonly config: ResolvedConfig }
  | { readonly ok: false; readonly issues: readonly ConfigIssue[] }

export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigIssue[]

  constructor(issues: readonly ConfigIssue[]) {
    super(
      [
        'Invalid Framework Shield configuration:',
        ...issues.map((issue) => `  - ${issue.path}: ${issue.message}`),
      ].join('\n'),
    )
    this.name = 'ConfigValidationError'
    this.issues = issues
  }
}

const CONFIG_KEYS: readonly string[] = Object.keys(DEFAULT_CONFIG)
const ROOT_PATH = '(root)'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Describes a received value for error messages. Strings are redacted and truncated. */
function describe(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(redact(value, { maxLength: 60 }))
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return Array.isArray(value) ? 'an array' : `a value of type ${typeof value}`
}

function quoteList(values: readonly string[]): string {
  return values.map((value) => `"${value}"`).join(', ')
}

function didYouMean(input: unknown, candidates: readonly string[]): string {
  const suggestion = typeof input === 'string' ? suggest(input, candidates) : undefined
  return suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`
}

function readEnum<T extends string>(
  value: unknown,
  path: string,
  allowed: readonly T[],
  issues: ConfigIssue[],
): T | undefined {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T
  }
  issues.push({
    path,
    message: `expected one of ${quoteList(allowed)}, received ${describe(value)}.${didYouMean(value, allowed)}`,
  })
  return undefined
}

function readBoolean(value: unknown, path: string, issues: ConfigIssue[]): boolean | undefined {
  if (typeof value === 'boolean') {
    return value
  }
  issues.push({ path, message: `expected true or false, received ${describe(value)}.` })
  return undefined
}

function ruleIdHint(key: string): string {
  const separator = key.indexOf('/')
  if (separator === -1) {
    return ''
  }
  const pillar = suggest(key.slice(0, separator), PILLARS)
  const corrected = `${pillar ?? key.slice(0, separator)}/${key.slice(separator + 1).toLowerCase()}`
  return isRuleId(corrected) && corrected !== key ? ` Did you mean "${corrected}"?` : ''
}

function readRules(value: unknown, issues: ConfigIssue[]): RuleOverrides | undefined {
  if (!isPlainObject(value)) {
    issues.push({
      path: 'rules',
      message: `expected an object keyed by rule id, received ${describe(value)}.`,
    })
    return undefined
  }

  const rules: Record<string, string> = {}
  for (const [key, setting] of Object.entries(value)) {
    const path = `rules[${JSON.stringify(redact(key, { maxLength: 80 }))}]`
    if (!isRuleId(key)) {
      issues.push({
        path,
        message: `not a valid rule id; expected "<pillar>/<kebab-case-name>" with pillar one of ${quoteList(PILLARS)}.${ruleIdHint(key)}`,
      })
      continue
    }
    if (setting === undefined) {
      continue
    }

    const pillar = key.slice(0, key.indexOf('/')) as Pillar
    const allowed = ['off', ...SEVERITIES.filter((s) => isSeverityAllowedFor(pillar, s))]
    if (isSeverity(setting) && !isSeverityAllowedFor(pillar, setting)) {
      issues.push({
        path,
        message: `${pillar} rules cannot be "${setting}"; the highest allowed severity is "${PILLAR_MAX_SEVERITY[pillar]}".`,
      })
    } else if (readEnum(setting, path, allowed, issues) !== undefined) {
      rules[key] = setting as string
    }
  }
  return Object.freeze(rules) as RuleOverrides
}

const BUDGET_CATEGORIES = ['script', 'style', 'html', 'asset'] as const
const BUDGET_KEYS: readonly string[] = ['compression', ...BUDGET_CATEGORIES, 'all']

function readBytes(value: unknown, path: string, issues: ConfigIssue[]): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value
  }
  issues.push({
    path,
    message: `expected a positive integer number of bytes, received ${describe(value)}.`,
  })
  return undefined
}

function readLimit(
  value: unknown,
  path: string,
  keys: readonly ('total' | 'each')[],
  issues: ConfigIssue[],
): Record<string, number> | undefined {
  if (!isPlainObject(value)) {
    issues.push({
      path,
      message: `expected an object with ${quoteList(keys)}, received ${describe(value)}.`,
    })
    return undefined
  }
  const limit: Record<string, number> = {}
  for (const [key, bytes] of Object.entries(value)) {
    if (!(keys as readonly string[]).includes(key)) {
      issues.push({
        path,
        message: `unknown key ${describe(key)}.${didYouMean(key, keys)} Valid keys: ${quoteList(keys)}.`,
      })
      continue
    }
    if (bytes === undefined) {
      continue
    }
    const read = readBytes(bytes, `${path}.${key}`, issues)
    if (read !== undefined) {
      limit[key] = read
    }
  }
  return Object.freeze(limit)
}

function readBudgets(value: unknown, issues: ConfigIssue[]): Budgets | undefined {
  if (!isPlainObject(value)) {
    issues.push({ path: 'budgets', message: `expected an object, received ${describe(value)}.` })
    return undefined
  }
  const budgets: Record<string, unknown> = {}
  for (const [key, setting] of Object.entries(value)) {
    const path = `budgets.${key}`
    if (!BUDGET_KEYS.includes(key)) {
      issues.push({
        path: 'budgets',
        message: `unknown key ${describe(key)}.${didYouMean(key, BUDGET_KEYS)} Valid keys: ${quoteList(BUDGET_KEYS)}.`,
      })
      continue
    }
    if (setting === undefined) {
      continue
    }
    const read =
      key === 'compression'
        ? readEnum<BudgetCompression>(setting, path, BUDGET_COMPRESSIONS, issues)
        : readLimit(setting, path, key === 'all' ? ['total'] : ['total', 'each'], issues)
    if (read !== undefined) {
      budgets[key] = read
    }
  }
  return Object.freeze(budgets)
}

/** Validates user configuration and fills in defaults. Never throws. */
export function validateConfig(input: unknown): ConfigValidationResult {
  if (input === undefined) {
    return { ok: true, config: DEFAULT_CONFIG }
  }
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: ROOT_PATH, message: `expected an object, received ${describe(input)}.` }],
    }
  }

  const issues: ConfigIssue[] = []
  for (const key of Object.keys(input)) {
    if (!CONFIG_KEYS.includes(key)) {
      issues.push({
        path: ROOT_PATH,
        message: `unknown option ${describe(key)}.${didYouMean(key, CONFIG_KEYS)} Valid options: ${quoteList(CONFIG_KEYS)}.`,
      })
    }
  }

  // `undefined` means "not set", so spreading partial objects keeps defaults.
  const { audit, optimize, sourceMaps, failOn, rules, budgets } = input
  const config = {
    audit: audit === undefined ? DEFAULT_CONFIG.audit : readBoolean(audit, 'audit', issues),
    optimize:
      optimize === undefined ? DEFAULT_CONFIG.optimize : readBoolean(optimize, 'optimize', issues),
    sourceMaps:
      sourceMaps === undefined
        ? DEFAULT_CONFIG.sourceMaps
        : readEnum<SourceMapPolicy>(sourceMaps, 'sourceMaps', SOURCE_MAP_POLICIES, issues),
    failOn:
      failOn === undefined
        ? DEFAULT_CONFIG.failOn
        : readEnum<FailOn>(failOn, 'failOn', FAIL_ON_VALUES, issues),
    rules: rules === undefined ? DEFAULT_CONFIG.rules : readRules(rules, issues),
    budgets: budgets === undefined ? DEFAULT_CONFIG.budgets : readBudgets(budgets, issues),
  }

  if (
    issues.length > 0 ||
    config.audit === undefined ||
    config.optimize === undefined ||
    config.sourceMaps === undefined ||
    config.failOn === undefined ||
    config.rules === undefined ||
    config.budgets === undefined
  ) {
    return { ok: false, issues }
  }
  return {
    ok: true,
    config: Object.freeze({
      audit: config.audit,
      optimize: config.optimize,
      sourceMaps: config.sourceMaps,
      failOn: config.failOn,
      rules: config.rules,
      budgets: config.budgets,
    }),
  }
}

/**
 * Validates user configuration and fills in defaults. Call it when an adapter
 * or the CLI initializes, so invalid configuration fails before any work runs.
 *
 * @throws {ConfigValidationError} listing every problem found.
 */
export function resolveConfig(input?: unknown): ResolvedConfig {
  const result = validateConfig(input)
  if (!result.ok) {
    throw new ConfigValidationError(result.issues)
  }
  return result.config
}
