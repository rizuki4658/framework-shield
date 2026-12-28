import { performance } from 'node:perf_hooks'
import type { BuildContext } from '../build/context.js'
import type { FailOn, ResolvedConfig, RuleSetting } from '../config/config.js'
import {
  isConfidence,
  isSeverity,
  isSeverityAllowedFor,
  isSeverityAtLeast,
} from '../types/classification.js'
import type { Severity } from '../types/classification.js'
import type { Diagnostic, Finding } from '../types/finding.js'
import { redact } from '../types/redaction.js'
import type { RuleId, RuleMetadata } from '../types/rule.js'
import { suggest } from '../utils/suggest.js'
import type { Analyzer, AnalyzerContext } from './analyzer.js'
import type { AnalyzerRegistry } from './registry.js'

/**
 * - `passed`: every required analyzer completed and no finding reaches `failOn`.
 * - `failed`: at least one finding reaches `failOn`.
 * - `incomplete`: a required analyzer failed, or part of the build output could
 *   not be read (an `error` diagnostic of the build context). Takes precedence
 *   over the others, because the audit cannot vouch for the build.
 * - `skipped`: `audit` is disabled in the configuration.
 */
export type AuditStatus = 'passed' | 'failed' | 'incomplete' | 'skipped'

export type AnalyzerStatus = 'completed' | 'failed' | 'skipped'

/** A severity change made by the user's configuration, kept apart from the analyzer's finding. */
export interface SeverityOverride {
  readonly source: 'config'
  readonly from: Severity
  readonly to: Severity
}

export interface AuditFinding {
  readonly analyzerId: string
  /** The analyzer's finding, never changed by configuration, including its confidence. */
  readonly finding: Finding
  /** Severity used for `failOn` and reports: the configured override, or `finding.severity`. */
  readonly severity: Severity
  /** Present only when the configuration changed the severity. */
  readonly override?: SeverityOverride
}

export interface AnalyzerResult {
  readonly analyzerId: string
  readonly required: boolean
  /** `skipped` when every rule of the analyzer is turned off, or the audit is disabled. */
  readonly status: AnalyzerStatus
  /** Wall-clock duration. 0 when skipped. */
  readonly durationMs: number
  readonly diagnostics: readonly Diagnostic[]
}

export interface AuditResult {
  /** Whether the build fails is decided by `createReport`, from this status. */
  readonly status: AuditStatus
  /** The `failOn` threshold the status was computed with. */
  readonly failOn: FailOn
  /** One result per registered analyzer, in registration order. */
  readonly analyzers: readonly AnalyzerResult[]
  /** Findings of every analyzer in registration order, after rule overrides. */
  readonly findings: readonly AuditFinding[]
  /** Audit-level diagnostics: build scan problems and unknown rule ids. */
  readonly diagnostics: readonly Diagnostic[]
  /** Configured rule ids that no registered analyzer declares. Reported, never ignored silently. */
  readonly unknownRuleIds: readonly RuleId[]
}

export interface RunAuditOptions {
  readonly registry: AnalyzerRegistry
  readonly build: BuildContext
  readonly config: ResolvedConfig
}

function ruleSetting(config: ResolvedConfig, ruleId: string): RuleSetting | undefined {
  return (config.rules as Readonly<Record<string, RuleSetting | undefined>>)[ruleId]
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return typeof error === 'string' ? error : 'a non-Error value was thrown'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Re-checks the finding contract at runtime, because analyzers may be written
 * in plain JavaScript. Returns a description of the first violation.
 */
function findingViolation(
  value: unknown,
  rules: ReadonlyMap<string, RuleMetadata>,
): string | undefined {
  if (!isRecord(value)) {
    return 'a finding must be an object'
  }
  const { ruleId, pillar, severity, confidence, message } = value
  const rule = typeof ruleId === 'string' ? rules.get(ruleId) : undefined
  if (rule === undefined) {
    return `rule ${JSON.stringify(ruleId)} is not declared by the analyzer`
  }
  if (pillar !== rule.pillar) {
    return `pillar ${JSON.stringify(pillar)} does not match rule "${rule.id}"`
  }
  if (!isSeverity(severity) || !isSeverityAllowedFor(rule.pillar, severity)) {
    return `severity ${JSON.stringify(severity)} is not allowed for ${rule.pillar} rule "${rule.id}"`
  }
  if (!isConfidence(confidence)) {
    return `confidence ${JSON.stringify(confidence)} is invalid`
  }
  if (severity === 'critical' && confidence !== 'high') {
    return `critical finding for rule "${rule.id}" has ${confidence} confidence; critical requires high confidence`
  }
  if (typeof message !== 'string') {
    return `finding for rule "${rule.id}" has no message`
  }
  return undefined
}

function toAuditFinding(
  analyzerId: string,
  finding: Finding,
  setting: RuleSetting | undefined,
): AuditFinding {
  if (setting === undefined || setting === 'off' || setting === finding.severity) {
    return Object.freeze({ analyzerId, finding, severity: finding.severity })
  }
  return Object.freeze({
    analyzerId,
    finding,
    severity: setting,
    override: Object.freeze({ source: 'config', from: finding.severity, to: setting }),
  })
}

interface AnalyzerOutcome {
  readonly result: AnalyzerResult
  readonly findings: readonly AuditFinding[]
}

function skipped(analyzer: Analyzer): AnalyzerOutcome {
  return {
    result: Object.freeze({
      analyzerId: analyzer.id,
      required: analyzer.required,
      status: 'skipped',
      durationMs: 0,
      diagnostics: Object.freeze([]),
    }),
    findings: [],
  }
}

async function runAnalyzer(analyzer: Analyzer, context: AnalyzerContext): Promise<AnalyzerOutcome> {
  const { config } = context
  if (analyzer.rules.every((rule) => ruleSetting(config, rule.id) === 'off')) {
    return skipped(analyzer)
  }

  const failureLevel = analyzer.required ? 'error' : 'warning'
  const name = JSON.stringify(analyzer.id)
  const diagnostics: Diagnostic[] = []
  const findings: AuditFinding[] = []
  let failed = false
  const start = performance.now()

  try {
    // Promise.resolve().then() also turns synchronous throws into rejections.
    const output: unknown = await Promise.resolve().then(() => analyzer.analyze(context))
    if (!isRecord(output) || !Array.isArray(output.findings)) {
      throw new Error('analyze() must resolve to an object with a findings array')
    }
    if (Array.isArray(output.diagnostics)) {
      diagnostics.push(...(output.diagnostics as Diagnostic[]))
    }

    const rules = new Map(analyzer.rules.map((rule) => [rule.id, rule]))
    for (const value of output.findings as unknown[]) {
      const violation = findingViolation(value, rules)
      if (violation !== undefined) {
        failed = true
        diagnostics.push({
          level: failureLevel,
          code: 'invalid-finding',
          message: redact(`Analyzer ${name} reported an invalid finding: ${violation}.`),
        })
        continue
      }
      const finding = value as Finding
      const setting = ruleSetting(config, finding.ruleId)
      if (setting !== 'off') {
        findings.push(toAuditFinding(analyzer.id, finding, setting))
      }
    }
  } catch (error) {
    failed = true
    diagnostics.push({
      level: failureLevel,
      code: 'analyzer-failed',
      message: redact(`Analyzer ${name} failed: ${errorMessage(error)}`),
    })
  }

  return {
    result: Object.freeze({
      analyzerId: analyzer.id,
      required: analyzer.required,
      status: failed ? 'failed' : 'completed',
      durationMs: performance.now() - start,
      diagnostics: Object.freeze(diagnostics),
    }),
    findings,
  }
}

function unknownRuleDiagnostic(ruleId: string, registry: AnalyzerRegistry): Diagnostic {
  const suggestion = suggest(
    ruleId,
    registry.rules.map((rule) => rule.id),
  )
  return {
    level: 'warning',
    code: 'unknown-rule',
    message: redact(
      `Rule "${ruleId}" is configured but not provided by any registered analyzer. ` +
        'It may belong to another adapter.' +
        (suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`),
    ),
  }
}

/**
 * Runs every registered analyzer against a build and applies the configured
 * rule overrides. Never throws because of an analyzer: failures are reported
 * in the result, so a report can always be produced.
 */
export async function runAudit(options: RunAuditOptions): Promise<AuditResult> {
  const { registry, build, config } = options

  const unknownRuleIds = (Object.keys(config.rules) as RuleId[]).filter(
    (ruleId) => registry.getRule(ruleId) === undefined,
  )
  const diagnostics = [
    ...build.diagnostics,
    ...unknownRuleIds.map((ruleId) => unknownRuleDiagnostic(ruleId, registry)),
  ]

  const context: AnalyzerContext = Object.freeze({ build, config })
  // Analyzers run concurrently; Promise.all keeps the registration order.
  const outcomes = config.audit
    ? await Promise.all(registry.analyzers.map((analyzer) => runAnalyzer(analyzer, context)))
    : registry.analyzers.map(skipped)

  const analyzers = outcomes.map((outcome) => outcome.result)
  const findings = outcomes.flatMap((outcome) => outcome.findings)

  const { failOn } = config
  let status: AuditStatus
  if (!config.audit) {
    status = 'skipped'
  } else if (
    build.diagnostics.some((diagnostic) => diagnostic.level === 'error') ||
    analyzers.some((result) => result.required && result.status === 'failed')
  ) {
    status = 'incomplete'
  } else if (
    failOn !== 'never' &&
    findings.some((finding) => isSeverityAtLeast(finding.severity, failOn))
  ) {
    status = 'failed'
  } else {
    status = 'passed'
  }

  return Object.freeze({
    status,
    failOn,
    analyzers: Object.freeze(analyzers),
    findings: Object.freeze(findings),
    diagnostics: Object.freeze(diagnostics),
    unknownRuleIds: Object.freeze(unknownRuleIds),
  })
}
