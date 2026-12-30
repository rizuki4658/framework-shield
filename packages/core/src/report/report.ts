import type { AuditFinding, AuditResult, AuditStatus, SeverityOverride } from '../analysis/audit.js'
import type { ArtifactKind } from '../build/artifact.js'
import type { BuildContext } from '../build/context.js'
import type { FailOn } from '../config/config.js'
import type {
  ArtifactChange,
  OptimizationMode,
  OptimizationResult,
  OptimizationStatus,
  OptimizedFile,
  OptimizerStatus,
} from '../optimization/pipeline.js'
import type { AnalyzerStatus } from '../analysis/audit.js'
import type { BundleCategory, BundleMetrics, MetricsTotal } from '../performance/bundle.js'
import { compareSeverity, isSeverityAtLeast } from '../types/classification.js'
import type { Severity } from '../types/classification.js'
import type {
  Diagnostic,
  Evidence,
  Finding,
  Remediation,
  SourceLocation,
} from '../types/finding.js'
import { assessBudgets, assessExposure } from './assessment.js'
import type { ReportBudgets, ReportConfig, ReportExposure } from './assessment.js'
import { createSanitizer } from './sanitize.js'
import type { Sanitizer } from './sanitize.js'

/**
 * Version 2 added `metrics`. Version 1 reports are described by
 * `REPORT_SCHEMA_V1` and the `ReportV1` type.
 */
export const REPORT_SCHEMA_VERSION = 2

/** ISO 8601 date and time with a time zone, e.g. `2026-12-17T08:30:00.000Z`. */
export const GENERATED_AT_PATTERN =
  '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$'
const GENERATED_AT_REGEXP = new RegExp(GENERATED_AT_PATTERN)

export type OutcomeReason =
  | {
      readonly code: 'audit-failed'
      readonly message: string
      readonly failOn: Severity
      /** Findings whose severity reaches `failOn`. */
      readonly findings: number
    }
  | {
      readonly code: 'audit-incomplete'
      readonly message: string
      /** Required analyzers that failed. */
      readonly analyzerIds: readonly string[]
    }
  | {
      readonly code: 'optimization-write-failed'
      readonly message: string
      /** Files the writer failed to write. */
      readonly files: readonly string[]
    }

export interface ReportOutcome {
  /** The only place that decides whether the build fails or the CLI exits non-zero. */
  readonly failBuild: boolean
  /** Empty when `failBuild` is `false`. */
  readonly reasons: readonly OutcomeReason[]
}

export interface ReportAnalyzer {
  readonly analyzerId: string
  readonly required: boolean
  readonly status: AnalyzerStatus
  readonly diagnostics: readonly Diagnostic[]
}

export interface ReportAudit {
  readonly status: AuditStatus
  readonly failOn: FailOn
  readonly analyzers: readonly ReportAnalyzer[]
  /** Sorted by effective severity (highest first), then rule id, then location. */
  readonly findings: readonly AuditFinding[]
  readonly diagnostics: readonly Diagnostic[]
  readonly unknownRuleIds: readonly string[]
}

export interface ReportOptimizer {
  readonly optimizerId: string
  readonly status: OptimizerStatus
  readonly diagnostics: readonly Diagnostic[]
}

export interface ReportOptimization {
  readonly mode: OptimizationMode
  readonly status: OptimizationStatus
  readonly optimizers: readonly ReportOptimizer[]
  readonly changes: readonly ArtifactChange[]
  readonly files: readonly OptimizedFile[]
  readonly diagnostics: readonly Diagnostic[]
}

/** Values that differ between identical runs. Everything outside `timings` is deterministic. */
export interface ReportTimings {
  /** Only present when the caller provides it; Core never reads the clock for reports. */
  readonly generatedAt?: string
  readonly analyzers: readonly { readonly analyzerId: string; readonly durationMs: number }[]
  readonly optimizers: readonly { readonly optimizerId: string; readonly durationMs: number }[]
}

/**
 * A sanitized, immutable report of one run. Contains no absolute paths, and
 * every text field has passed a final runtime redaction. Its JSON form is
 * described by `REPORT_SCHEMA`.
 */
/** Sizes of the build output, see `measureBundleMetrics`. */
export type ReportMetrics = BundleMetrics

export interface Report {
  readonly schemaVersion: typeof REPORT_SCHEMA_VERSION
  readonly outcome: ReportOutcome
  readonly build: { readonly artifactCount: number; readonly totalSize: number }
  /** Absent when the caller measured no metrics. */
  readonly metrics?: ReportMetrics
  /** Absent when no audit was run. */
  readonly audit?: ReportAudit
  /** Fingerprint exposure, from the audit's findings. Absent when no audit was run. */
  readonly exposure?: ReportExposure
  /**
   * Compliance of every configured budget limit. Absent without an audit, without
   * `config`, or without limits.
   */
  readonly budgets?: ReportBudgets
  /** Absent when no optimization was run. */
  readonly optimization?: ReportOptimization
  /** Problems found while building the report, e.g. a path that was removed. */
  readonly diagnostics: readonly Diagnostic[]
  readonly timings: ReportTimings
}

/**
 * A report of schema version 1: the same as version 2 without `metrics`.
 * Kept so that consumers can read reports written before version 2.
 */
export type ReportV1 = Omit<Report, 'schemaVersion' | 'metrics' | 'exposure' | 'budgets'> & {
  readonly schemaVersion: 1
}

export interface CreateReportOptions {
  /** The final build context: after optimizations were applied. */
  readonly build: BuildContext
  readonly audit?: AuditResult
  readonly optimization?: OptimizationResult
  /**
   * Sizes of the final build output, from `measureBundleMetrics` or
   * `measureReportMetrics`. `undefined`: the report has no metrics.
   */
  readonly metrics?: BundleMetrics | undefined
  /**
   * The configuration of the audit: rules turned off make the exposure
   * partial, and the budgets give the budget compliance. Without it, no rule
   * counts as turned off and there is no budget compliance.
   */
  readonly config?: ReportConfig | undefined
  /**
   * Exact values to mask everywhere in the report, e.g. detected secrets or
   * known environment values. Unlisted secrets are not detected here.
   */
  readonly secrets?: readonly string[]
  /** ISO 8601 timestamp, see `GENERATED_AT_PATTERN`. */
  readonly generatedAt?: string
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
    Object.freeze(value)
  }
  return value
}

function compareText(a: string, b: string): number {
  // Code-unit order, not localeCompare: the result must not depend on the locale.
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

function compareFindings(a: AuditFinding, b: AuditFinding): number {
  const la = a.finding.location
  const lb = b.finding.location
  return (
    compareSeverity(b.severity, a.severity) ||
    compareText(a.finding.ruleId, b.finding.ruleId) ||
    compareText(la?.file ?? '', lb?.file ?? '') ||
    (la?.line ?? 0) - (lb?.line ?? 0) ||
    (la?.column ?? 0) - (lb?.column ?? 0)
  )
}

const ITEM_MAX_LENGTH = 100

/** Rebuilds every object field by field, so unknown properties never reach the report. */
class ReportBuilder {
  readonly diagnostics: Diagnostic[] = []

  constructor(
    private readonly sanitize: Sanitizer,
    /** The kind of an artifact of the build output, by its path in the report. */
    private readonly artifactKind: (path: string) => ArtifactKind | undefined,
  ) {}

  private removed(code: string, what: string, reason: string): void {
    this.diagnostics.push({
      level: 'warning',
      code,
      message: this.sanitize.text(`Removed ${what} from the report, because ${reason}.`),
    })
  }

  private pathRemoved(what: string): void {
    this.removed('path-removed', what, 'it is not relative to the build output')
  }

  diagnostic(diagnostic: Diagnostic): Diagnostic {
    const file = diagnostic.file === undefined ? undefined : this.sanitize.path(diagnostic.file)
    if (diagnostic.file !== undefined && file === undefined) {
      this.pathRemoved(`the file of diagnostic "${diagnostic.code}"`)
    }
    return {
      level: diagnostic.level,
      code: this.sanitize.text(diagnostic.code, ITEM_MAX_LENGTH),
      message: this.sanitize.text(diagnostic.message),
      ...(file === undefined ? {} : { file }),
    }
  }

  diagnosticList(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    return diagnostics.map((diagnostic) => this.diagnostic(diagnostic))
  }

  private location(location: SourceLocation, ruleId: string): SourceLocation | undefined {
    const file = this.sanitize.path(location.file)
    if (file === undefined) {
      this.pathRemoved(`a location of rule "${ruleId}"`)
      return undefined
    }
    return {
      file,
      ...(location.line === undefined ? {} : { line: location.line }),
      ...(location.column === undefined ? {} : { column: location.column }),
    }
  }

  private evidence(evidence: Evidence, ruleId: string): Evidence | undefined {
    switch (evidence.kind) {
      case 'snippet': {
        const location =
          evidence.location === undefined ? undefined : this.location(evidence.location, ruleId)
        // A snippet quotes an artifact. Only quotes of a deployed artifact are
        // kept: a source map can contain the original sources, and a snippet
        // without an artifact cannot be checked.
        const kind = location === undefined ? undefined : this.artifactKind(location.file)
        if (kind === undefined || kind === 'sourcemap') {
          this.removed(
            'evidence-removed',
            `a snippet of rule "${ruleId}"`,
            kind === 'sourcemap'
              ? 'it quotes a source map, which can contain original sources'
              : 'it does not quote an artifact of the build output',
          )
          return undefined
        }
        return {
          kind: 'snippet',
          text: this.sanitize.snippet(evidence.text),
          ...(location === undefined ? {} : { location }),
        }
      }
      case 'measurement': {
        const { value, limit } = evidence
        if (!Number.isFinite(value) || (limit !== undefined && !Number.isFinite(limit))) {
          this.removed(
            'evidence-removed',
            `a measurement of rule "${ruleId}"`,
            'it is not a finite number',
          )
          return undefined
        }
        return {
          kind: 'measurement',
          metric: this.sanitize.text(evidence.metric, ITEM_MAX_LENGTH),
          value,
          unit: evidence.unit,
          ...(limit === undefined ? {} : { limit }),
        }
      }
      case 'artifact': {
        const path = this.sanitize.path(evidence.path)
        if (path === undefined) {
          this.pathRemoved(`an artifact evidence of rule "${ruleId}"`)
          return undefined
        }
        return { kind: 'artifact', path }
      }
    }
  }

  private remediation(remediation: Remediation): Remediation {
    return {
      summary: this.sanitize.text(remediation.summary),
      safety: remediation.safety,
      ...(remediation.docsUrl === undefined
        ? {}
        : { docsUrl: this.sanitize.text(remediation.docsUrl) }),
    }
  }

  private finding(finding: Finding): Finding {
    const location =
      finding.location === undefined ? undefined : this.location(finding.location, finding.ruleId)
    const evidence = finding.evidence
      ?.map((item) => this.evidence(item, finding.ruleId))
      .filter((item): item is Evidence => item !== undefined)
    // The assertion is safe: pillar, severity, and confidence are copied
    // unchanged from a finding the audit runner already validated.
    return {
      ruleId: finding.ruleId,
      pillar: finding.pillar,
      severity: finding.severity,
      confidence: finding.confidence,
      message: this.sanitize.text(finding.message),
      ...(location === undefined ? {} : { location }),
      ...(evidence === undefined ? {} : { evidence }),
      ...(finding.remediation === undefined
        ? {}
        : { remediation: this.remediation(finding.remediation) }),
    } as Finding
  }

  private auditFinding(auditFinding: AuditFinding): AuditFinding {
    const { override } = auditFinding
    return {
      analyzerId: auditFinding.analyzerId,
      finding: this.finding(auditFinding.finding),
      severity: auditFinding.severity,
      ...(override === undefined
        ? {}
        : {
            override: {
              source: override.source,
              from: override.from,
              to: override.to,
            } satisfies SeverityOverride,
          }),
    }
  }

  audit(audit: AuditResult): ReportAudit {
    return {
      status: audit.status,
      failOn: audit.failOn,
      analyzers: audit.analyzers.map((analyzer) => ({
        analyzerId: analyzer.analyzerId,
        required: analyzer.required,
        status: analyzer.status,
        diagnostics: this.diagnosticList(analyzer.diagnostics),
      })),
      findings: [...audit.findings].sort(compareFindings).map((f) => this.auditFinding(f)),
      diagnostics: this.diagnosticList(audit.diagnostics),
      unknownRuleIds: audit.unknownRuleIds.map((id) => this.sanitize.text(id, ITEM_MAX_LENGTH)),
    }
  }

  private changedPath(path: string): string | undefined {
    const sanitized = this.sanitize.path(path)
    if (sanitized === undefined) {
      this.pathRemoved('an optimization entry')
    }
    return sanitized
  }

  optimization(optimization: OptimizationResult): ReportOptimization {
    const changes: ArtifactChange[] = []
    for (const change of optimization.changes) {
      const path = this.changedPath(change.path)
      if (path !== undefined) {
        const { optimizerId, beforeSize, afterSize } = change
        changes.push({ optimizerId, path, beforeSize, afterSize })
      }
    }
    const files: OptimizedFile[] = []
    for (const file of optimization.files) {
      const path = this.changedPath(file.path)
      if (path !== undefined) {
        const { originalSize, optimizedSize, write } = file
        files.push({ path, originalSize, optimizedSize, write })
      }
    }
    return {
      mode: optimization.mode,
      status: optimization.status,
      optimizers: optimization.optimizers.map((optimizer) => ({
        optimizerId: optimizer.optimizerId,
        status: optimizer.status,
        diagnostics: this.diagnosticList(optimizer.diagnostics),
      })),
      changes,
      files,
      diagnostics: this.diagnosticList(optimization.diagnostics),
    }
  }
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** Derives the outcome from the sanitized report sections. */
function evaluateOutcome(audit?: ReportAudit, optimization?: ReportOptimization): ReportOutcome {
  const reasons: OutcomeReason[] = []

  if (audit?.status === 'incomplete') {
    const analyzerIds = audit.analyzers
      .filter((analyzer) => analyzer.required && analyzer.status === 'failed')
      .map((analyzer) => analyzer.analyzerId)
    const unreadable = audit.diagnostics.filter(
      (diagnostic) => diagnostic.level === 'error' && diagnostic.code === 'unreadable-directory',
    )
    const parts: string[] = []
    if (analyzerIds.length > 0) {
      parts.push(
        `${plural(analyzerIds.length, 'required analyzer')} failed: ` +
          `${analyzerIds.map((id) => `"${id}"`).join(', ')}.`,
      )
    }
    if (unreadable.some((diagnostic) => diagnostic.file === undefined)) {
      // The root itself: nothing below it was listed.
      parts.push('The build output directory could not be read.')
    } else if (unreadable.length > 0) {
      const shown = unreadable.slice(0, 3).map((diagnostic) => `"${diagnostic.file ?? ''}"`)
      const more = unreadable.length > 3 ? `, and ${String(unreadable.length - 3)} more` : ''
      parts.push(
        `${unreadable.length === 1 ? '1 directory' : `${String(unreadable.length)} directories`} ` +
          `of the build output could not be read: ${shown.join(', ')}${more}.`,
      )
    }
    reasons.push({
      code: 'audit-incomplete',
      message: `${parts.join(' ')} The audit cannot vouch for the build.`,
      analyzerIds,
    })
  } else if (audit?.status === 'failed' && audit.failOn !== 'never') {
    const { failOn } = audit
    const findings = audit.findings.filter((f) => isSeverityAtLeast(f.severity, failOn)).length
    reasons.push({
      code: 'audit-failed',
      message: `The audit found ${plural(findings, 'finding')} at or above "${failOn}".`,
      failOn,
      findings,
    })
  }

  if (optimization?.status === 'error') {
    const files = optimization.files
      .filter((file) => file.write === 'failed')
      .map((file) => file.path)
    reasons.push({
      code: 'optimization-write-failed',
      message:
        'Writing optimizations failed. The build output may be partially optimized; ' +
        'see the optimization files for what was written.',
      files,
    })
  }

  return { failBuild: reasons.length > 0, reasons }
}

function copyTotal(total: MetricsTotal): MetricsTotal {
  return {
    artifacts: total.artifacts,
    raw: total.raw,
    gzip: total.gzip,
    ...(total.brotli === undefined ? {} : { brotli: total.brotli }),
  }
}

/** The metrics with only the fields of the schema, in a fixed key order. */
function copyMetrics(metrics: BundleMetrics): ReportMetrics {
  const { runtime } = metrics
  const categories = {} as Record<BundleCategory, MetricsTotal>
  for (const category of ['script', 'style', 'html', 'asset', 'other'] as const) {
    categories[category] = copyTotal(metrics.categories[category])
  }
  return {
    runtime: {
      node: runtime.node,
      zlib: runtime.zlib,
      ...(runtime.brotli === undefined ? {} : { brotli: runtime.brotli }),
      gzipLevel: runtime.gzipLevel,
      ...(runtime.brotliQuality === undefined ? {} : { brotliQuality: runtime.brotliQuality }),
    },
    categories,
    all: copyTotal(metrics.all),
  }
}

/**
 * Builds the report for one run. Sanitizes every text and path, sorts
 * findings, and decides the outcome. Never changes its inputs.
 *
 * @throws {TypeError} when `generatedAt` is not an ISO 8601 timestamp.
 */
export function createReport(options: CreateReportOptions): Report {
  const { build, audit, optimization, generatedAt } = options
  if (generatedAt !== undefined && !GENERATED_AT_REGEXP.test(generatedAt)) {
    throw new TypeError('generatedAt must be an ISO 8601 date and time with a time zone')
  }

  const builder = new ReportBuilder(
    createSanitizer({ rootDir: build.metadata.rootDir, secrets: options.secrets ?? [] }),
    (path) => build.getArtifact(path)?.kind,
  )
  const auditSection = audit === undefined ? undefined : builder.audit(audit)
  const optimizationSection =
    optimization === undefined ? undefined : builder.optimization(optimization)

  return deepFreeze({
    schemaVersion: REPORT_SCHEMA_VERSION,
    outcome: evaluateOutcome(auditSection, optimizationSection),
    build: {
      artifactCount: build.metadata.artifactCount,
      totalSize: build.metadata.totalSize,
    },
    ...(options.metrics === undefined ? {} : { metrics: copyMetrics(options.metrics) }),
    ...(auditSection === undefined
      ? {}
      : (() => {
          const budgets =
            options.config === undefined
              ? undefined
              : assessBudgets(auditSection, options.config, options.metrics)
          return {
            audit: auditSection,
            exposure: assessExposure(auditSection, options.config),
            ...(budgets === undefined ? {} : { budgets }),
          }
        })()),
    ...(optimizationSection === undefined ? {} : { optimization: optimizationSection }),
    diagnostics: builder.diagnostics,
    timings: {
      ...(generatedAt === undefined ? {} : { generatedAt }),
      analyzers: (audit?.analyzers ?? []).map(({ analyzerId, durationMs }) => ({
        analyzerId,
        durationMs,
      })),
      optimizers: (optimization?.optimizers ?? []).map(({ optimizerId, durationMs }) => ({
        optimizerId,
        durationMs,
      })),
    },
  })
}
