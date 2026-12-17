export {
  CONFIDENCE_DEFINITIONS,
  CONFIDENCES,
  compareSeverity,
  isConfidence,
  isPillar,
  isSeverity,
  isSeverityAtLeast,
  PILLARS,
  SEVERITIES,
  SEVERITY_DEFINITIONS,
} from './types/classification.js'
export type { Confidence, LevelDefinition, Pillar, Severity } from './types/classification.js'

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
