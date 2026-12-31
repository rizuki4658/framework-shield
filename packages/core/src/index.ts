export {
  CONFIDENCE_DEFINITIONS,
  CONFIDENCES,
  compareSeverity,
  isConfidence,
  isPillar,
  isSeverity,
  isSeverityAllowedFor,
  isSeverityAtLeast,
  PILLAR_MAX_SEVERITY,
  PILLARS,
  SEVERITIES,
  SEVERITY_DEFINITIONS,
} from './types/classification.js'
export type {
  Confidence,
  LevelDefinition,
  Pillar,
  Severity,
  SeverityFor,
} from './types/classification.js'

export { DEFAULT_REDACTION_MAX_LENGTH, REDACTION_MASK, redact } from './types/redaction.js'
export type { RedactedText, RedactOptions } from './types/redaction.js'

export { isRuleId } from './types/rule.js'
export type { RuleId, RuleMetadata } from './types/rule.js'

export { DIAGNOSTIC_LEVELS, MEASUREMENT_UNITS, REMEDIATION_SAFETIES } from './types/finding.js'
export type {
  ArtifactEvidence,
  Diagnostic,
  DiagnosticLevel,
  Evidence,
  Finding,
  MeasurementEvidence,
  MeasurementUnit,
  Remediation,
  RemediationSafety,
  SnippetEvidence,
  SourceLocation,
} from './types/finding.js'

export {
  BUDGET_COMPRESSIONS,
  DEFAULT_CONFIG,
  defineConfig,
  FAIL_ON_VALUES,
  SOURCE_MAP_POLICIES,
} from './config/config.js'
export type {
  BudgetCompression,
  BudgetLimit,
  Budgets,
  FailOn,
  FrameworkShieldConfig,
  ResolvedConfig,
  RuleOverrides,
  RuleSetting,
  SourceMapPolicy,
} from './config/config.js'
export { CONFIG_SCHEMA } from './config/schema.js'
export { ConfigValidationError, resolveConfig, validateConfig } from './config/validate.js'
export type { ConfigIssue, ConfigValidationResult } from './config/validate.js'

export { ARTIFACT_KINDS } from './build/artifact.js'
export type { ArtifactKind, BuildArtifact } from './build/artifact.js'
export { createBuildContext } from './build/context.js'
export type { BuildContext, BuildMetadata, CreateBuildContextOptions } from './build/context.js'

export type { Analyzer, AnalyzerContext, AnalyzerOutput } from './analysis/analyzer.js'
export { createAnalyzerRegistry } from './analysis/registry.js'
export { createDefaultAnalyzerRegistry } from './analysis/default-registry.js'
export type { AnalyzerRegistry } from './analysis/registry.js'
export { runAudit } from './analysis/audit.js'
export type {
  AnalyzerResult,
  AnalyzerStatus,
  AuditFinding,
  AuditResult,
  AuditStatus,
  RunAuditOptions,
  SeverityOverride,
} from './analysis/audit.js'

export { createFingerprintAnalyzer, MAX_FINGERPRINT_SNIPPETS } from './fingerprint/analyzer.js'
export type { CreateFingerprintAnalyzerOptions } from './fingerprint/analyzer.js'
export type { FingerprintRule, FingerprintSignature } from './fingerprint/signature.js'

export { OPTIMIZABLE_ARTIFACT_KINDS } from './optimization/optimizer.js'
export type {
  OptimizableArtifactKind,
  Optimizer,
  OptimizerInput,
} from './optimization/optimizer.js'
export { runOptimization } from './optimization/pipeline.js'
export type {
  ArtifactChange,
  OptimizationMode,
  OptimizationResult,
  OptimizationStatus,
  OptimizedFile,
  OptimizerResult,
  OptimizerStatus,
  RunOptimizationOptions,
  WriteStatus,
} from './optimization/pipeline.js'
export { createDiskWriter } from './optimization/writer.js'
export type { ArtifactWriter } from './optimization/writer.js'

export { createReport, GENERATED_AT_PATTERN, REPORT_SCHEMA_VERSION } from './report/report.js'
export type {
  CreateReportOptions,
  OutcomeReason,
  Report,
  ReportAnalyzer,
  ReportAudit,
  ReportMetrics,
  ReportOptimization,
  ReportOptimizer,
  ReportOutcome,
  ReportTimings,
  ReportV1,
} from './report/report.js'
export { REPORT_SCHEMA, REPORT_SCHEMA_V1 } from './report/schema.js'
export { formatJsonReport, formatTextSummary, printable } from './report/format.js'
export { formatTerminalReport } from './report/terminal.js'
export { formatHtmlReport } from './report/html.js'
export { readReport, ReportReadError } from './report/read.js'
export type { ReadReport, ReportReadErrorCode } from './report/read.js'
export { compareReports } from './report/compare.js'
export type {
  BudgetLimitChange,
  BudgetsComparison,
  CategoryDeltas,
  ComparableReport,
  ComparisonNote,
  ExposureComparison,
  FindingGroup,
  FindingSide,
  FindingsComparison,
  MetricsComparison,
  NotComparableReason,
  ReportComparison,
  SeverityCounts,
  SignalChange,
  SizeComparison,
  TotalDelta,
} from './report/compare.js'
export type {
  BudgetScope,
  BudgetStatus,
  ExposureLevel,
  ExposureSignal,
  ReportBudgetLimit,
  ReportBudgets,
  ReportConfig,
  ReportExposure,
} from './report/assessment.js'
export type { TerminalReportOptions } from './report/terminal.js'
export {
  isPathInside,
  isSamePath,
  ReportWriteError,
  writeReportFile,
} from './report/report-file.js'

export { FINGERPRINT_CATALOG } from './fingerprint/catalog/catalog.js'
export type { FingerprintCatalogEntry } from './fingerprint/catalog/catalog.js'
export { createFrameworkFingerprintAnalyzer } from './fingerprint/catalog/analyzer.js'
export { summarizeFrameworks } from './fingerprint/catalog/summary.js'
export type { FrameworkSummary } from './fingerprint/catalog/summary.js'

export { createSourceMapAnalyzer } from './hardening/source-maps.js'
export { createDevelopmentArtifactAnalyzer } from './hardening/development-artifacts.js'
export { measureBundle, measureBundleMetrics, measureReportMetrics } from './performance/bundle.js'
export type {
  BundleCategory,
  BundleMeasurement,
  BundleMetrics,
  CategoryTotal,
  MeasureBundleMetricsOptions,
  MeasureBundleOptions,
  MeasuredArtifact,
  MetricsTotal,
} from './performance/bundle.js'
export { createBudgetAnalyzer } from './performance/budgets.js'
export { createMetadataAnalyzer } from './hardening/metadata.js'
