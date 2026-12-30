import { FAIL_ON_VALUES } from '../config/config.js'
import { CONFIDENCES, PILLARS, SEVERITIES } from '../types/classification.js'
import { DIAGNOSTIC_LEVELS, MEASUREMENT_UNITS, REMEDIATION_SAFETIES } from '../types/finding.js'
import { RULE_ID_PATTERN } from '../types/rule.js'
import { GENERATED_AT_PATTERN, REPORT_SCHEMA_VERSION } from './report.js'

// Built from the same constants as the TypeScript types. Tests validate every
// report createReport produces against this schema.

// Relative POSIX paths inside the build output: no leading `/`, no drive
// letter, no backslash, and no `..` segment.
const RELATIVE_PATH = {
  type: 'string',
  pattern: '^(?![A-Za-z]:)(?!/)(?!(?:[^/]*/)*\\.\\.(?:/|$))[^\\\\]+$',
} as const
const ID = { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' } as const
const SIZE = { type: 'integer', minimum: 0 } as const
const DURATION = { type: 'number', minimum: 0 } as const

// `const` type parameters keep enum and const values literal in the emitted types.
function object<
  const P extends Record<string, unknown>,
  const R extends readonly (keyof P & string)[],
>(properties: P, required: R) {
  return { type: 'object', additionalProperties: false, required, properties } as const
}

function list<const T>(items: T) {
  return { type: 'array', items } as const
}

const diagnostic = object(
  {
    level: { enum: [...DIAGNOSTIC_LEVELS] },
    code: { type: 'string' },
    message: { type: 'string' },
    file: RELATIVE_PATH,
  },
  ['level', 'code', 'message'],
)

const location = object(
  {
    file: RELATIVE_PATH,
    line: { type: 'integer', minimum: 1 },
    column: { type: 'integer', minimum: 1 },
  },
  ['file'],
)

const evidence = {
  oneOf: [
    object({ kind: { const: 'snippet' }, text: { type: 'string' }, location }, ['kind', 'text']),
    object(
      {
        kind: { const: 'measurement' },
        metric: { type: 'string' },
        value: { type: 'number' },
        unit: { enum: [...MEASUREMENT_UNITS] },
        limit: { type: 'number' },
      },
      ['kind', 'metric', 'value', 'unit'],
    ),
    object({ kind: { const: 'artifact' }, path: RELATIVE_PATH }, ['kind', 'path']),
  ],
} as const

const remediation = object(
  {
    summary: { type: 'string' },
    safety: { enum: [...REMEDIATION_SAFETIES] },
    docsUrl: { type: 'string' },
  },
  ['summary', 'safety'],
)

function when<const C extends Record<string, unknown>, const T extends Record<string, unknown>>(
  condition: C,
  then: T,
) {
  const keys = Object.keys(condition)
  return {
    if: { type: 'object', required: keys, properties: condition },
    then: { type: 'object', properties: then },
  } as const
}

const finding = {
  ...object(
    {
      ruleId: { type: 'string', pattern: RULE_ID_PATTERN },
      pillar: { enum: [...PILLARS] },
      severity: { enum: [...SEVERITIES] },
      confidence: { enum: [...CONFIDENCES] },
      message: { type: 'string' },
      location,
      evidence: list(evidence),
      remediation,
    },
    ['ruleId', 'pillar', 'severity', 'confidence', 'message'],
  ),
  allOf: [
    // Critical requires high confidence.
    when({ severity: { const: 'critical' } }, { confidence: { const: 'high' } }),
    // Fingerprint findings are never critical.
    when({ pillar: { const: 'fingerprint' } }, { severity: { not: { const: 'critical' } } }),
    // The rule id prefix matches the pillar.
    ...PILLARS.map((pillar) =>
      when({ pillar: { const: pillar } }, { ruleId: { type: 'string', pattern: `^${pillar}/` } }),
    ),
  ],
} as const

const auditFinding = object(
  {
    analyzerId: ID,
    finding,
    severity: { enum: [...SEVERITIES] },
    override: object(
      {
        source: { const: 'config' },
        from: { enum: [...SEVERITIES] },
        to: { enum: [...SEVERITIES] },
      },
      ['source', 'from', 'to'],
    ),
  },
  ['analyzerId', 'finding', 'severity'],
)

const outcomeReason = {
  oneOf: [
    object(
      {
        code: { const: 'audit-failed' },
        message: { type: 'string' },
        failOn: { enum: [...SEVERITIES] },
        findings: SIZE,
      },
      ['code', 'message', 'failOn', 'findings'],
    ),
    object(
      { code: { const: 'audit-incomplete' }, message: { type: 'string' }, analyzerIds: list(ID) },
      ['code', 'message', 'analyzerIds'],
    ),
    object(
      {
        code: { const: 'optimization-write-failed' },
        message: { type: 'string' },
        files: list(RELATIVE_PATH),
      },
      ['code', 'message', 'files'],
    ),
  ],
} as const

const audit = object(
  {
    status: { enum: ['passed', 'failed', 'incomplete', 'skipped'] },
    failOn: { enum: [...FAIL_ON_VALUES] },
    analyzers: list(
      object(
        {
          analyzerId: ID,
          required: { type: 'boolean' },
          status: { enum: ['completed', 'failed', 'skipped'] },
          diagnostics: list(diagnostic),
        },
        ['analyzerId', 'required', 'status', 'diagnostics'],
      ),
    ),
    findings: list(auditFinding),
    diagnostics: list(diagnostic),
    unknownRuleIds: list({ type: 'string', pattern: RULE_ID_PATTERN }),
  },
  ['status', 'failOn', 'analyzers', 'findings', 'diagnostics', 'unknownRuleIds'],
)

const optimization = object(
  {
    mode: { enum: ['dry-run', 'apply'] },
    status: { enum: ['completed', 'partial', 'error'] },
    optimizers: list(
      object(
        {
          optimizerId: ID,
          status: { enum: ['completed', 'failed'] },
          diagnostics: list(diagnostic),
        },
        ['optimizerId', 'status', 'diagnostics'],
      ),
    ),
    changes: list(
      object({ optimizerId: ID, path: RELATIVE_PATH, beforeSize: SIZE, afterSize: SIZE }, [
        'optimizerId',
        'path',
        'beforeSize',
        'afterSize',
      ]),
    ),
    files: list(
      object(
        {
          path: RELATIVE_PATH,
          originalSize: SIZE,
          optimizedSize: SIZE,
          write: { enum: ['written', 'failed', 'not-written'] },
        },
        ['path', 'originalSize', 'optimizedSize', 'write'],
      ),
    ),
    diagnostics: list(diagnostic),
  },
  ['mode', 'status', 'optimizers', 'changes', 'files', 'diagnostics'],
)

const outcome = object({ failBuild: { type: 'boolean' }, reasons: list(outcomeReason) }, [
  'failBuild',
  'reasons',
])

const build = object({ artifactCount: SIZE, totalSize: SIZE }, ['artifactCount', 'totalSize'])

const timings = object(
  {
    generatedAt: { type: 'string', pattern: GENERATED_AT_PATTERN },
    analyzers: list(object({ analyzerId: ID, durationMs: DURATION }, ['analyzerId', 'durationMs'])),
    optimizers: list(
      object({ optimizerId: ID, durationMs: DURATION }, ['optimizerId', 'durationMs']),
    ),
  },
  ['analyzers', 'optimizers'],
)

const REQUIRED = ['schemaVersion', 'outcome', 'build', 'diagnostics', 'timings'] as const

const VERSION_STRING = { type: 'string', minLength: 1 } as const
const GZIP_LEVEL = { type: 'integer', minimum: 0, maximum: 9 } as const
const BROTLI_QUALITY = { type: 'integer', minimum: 0, maximum: 11 } as const

function categories<const T>(total: T) {
  return object({ script: total, style: total, html: total, asset: total, other: total }, [
    'script',
    'style',
    'html',
    'asset',
    'other',
  ])
}

// Two exclusive shapes: without Brotli (no brotli size anywhere, no
// brotliQuality) and with Brotli (a brotli size in every total). A Brotli size
// that was not measured is absent, never 0.
const gzipTotal = object({ artifacts: SIZE, raw: SIZE, gzip: SIZE }, ['artifacts', 'raw', 'gzip'])
const brotliTotal = object({ artifacts: SIZE, raw: SIZE, gzip: SIZE, brotli: SIZE }, [
  'artifacts',
  'raw',
  'gzip',
  'brotli',
])
const runtimeFields = { node: VERSION_STRING, zlib: VERSION_STRING, brotli: VERSION_STRING }

const metrics = {
  oneOf: [
    object(
      {
        runtime: object({ ...runtimeFields, gzipLevel: GZIP_LEVEL }, ['node', 'zlib', 'gzipLevel']),
        categories: categories(gzipTotal),
        all: gzipTotal,
      },
      ['runtime', 'categories', 'all'],
    ),
    object(
      {
        runtime: object(
          { ...runtimeFields, gzipLevel: GZIP_LEVEL, brotliQuality: BROTLI_QUALITY },
          ['node', 'zlib', 'gzipLevel', 'brotliQuality'],
        ),
        categories: categories(brotliTotal),
        all: brotliTotal,
      },
      ['runtime', 'categories', 'all'],
    ),
  ],
} as const

const SIGNAL_LEVEL = { enum: ['low', 'medium', 'high'] } as const
const NAME_LIST = list({ type: 'string' })

const exposure = object(
  {
    level: { enum: ['none', 'low', 'medium', 'high', 'not-assessed'] },
    partial: { type: 'boolean' },
    frameworks: list(
      object(
        {
          framework: { type: 'string' },
          confidence: { enum: [...CONFIDENCES] },
          signatures: NAME_LIST,
        },
        ['framework', 'confidence', 'signatures'],
      ),
    ),
    signals: list(
      object(
        {
          ruleId: { type: 'string', pattern: RULE_ID_PATTERN },
          level: SIGNAL_LEVEL,
          findings: { type: 'integer', minimum: 1 },
          runtimeRequired: { type: 'boolean' },
        },
        ['ruleId', 'level', 'findings'],
      ),
    ),
    disabledRules: NAME_LIST,
    incompleteAnalyzers: NAME_LIST,
  },
  ['level', 'partial', 'frameworks', 'signals', 'disabledRules', 'incompleteAnalyzers'],
)

const BUDGET_STATUS = { enum: ['within', 'exceeded', 'not-measured'] } as const

const budgets = object(
  {
    compression: { enum: ['none', 'gzip', 'brotli'] },
    status: BUDGET_STATUS,
    limits: list(
      object(
        {
          scope: { enum: ['script', 'style', 'html', 'asset', 'all'] },
          kind: { enum: ['total', 'each'] },
          limit: { type: 'integer', minimum: 1 },
          status: BUDGET_STATUS,
          measured: SIZE,
          violations: { type: 'integer', minimum: 1 },
        },
        ['scope', 'kind', 'limit', 'status'],
      ),
    ),
  },
  ['compression', 'status', 'limits'],
)

/**
 * JSON Schema (draft-07) of version 1 of the JSON report, unchanged. Version 1
 * reports, written before version 2, are still described by it.
 */
export const REPORT_SCHEMA_V1 = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'Framework Shield report',
  ...object(
    {
      schemaVersion: { const: 1 },
      outcome,
      build,
      audit,
      optimization,
      diagnostics: list(diagnostic),
      timings,
    },
    REQUIRED,
  ),
} as const

/**
 * JSON Schema (draft-07) of the JSON report, the public contract for CI and
 * third-party tools. Incompatible changes require a new `schemaVersion`:
 * version 2 added `metrics`, and later `exposure` and `budgets`, all optional
 * (see `REPORT_SCHEMA_V1` for version 1).
 */
export const REPORT_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'Framework Shield report',
  ...object(
    {
      schemaVersion: { const: REPORT_SCHEMA_VERSION },
      outcome,
      build,
      metrics,
      audit,
      exposure,
      budgets,
      optimization,
      diagnostics: list(diagnostic),
      timings,
    },
    REQUIRED,
  ),
} as const
