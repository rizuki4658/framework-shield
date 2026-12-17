import { isSeverityAllowedFor, PILLARS, SEVERITIES } from '../types/classification.js'
import { RULE_ID_PATTERN } from '../types/rule.js'
import {
  BUDGET_COMPRESSIONS,
  DEFAULT_CONFIG,
  FAIL_ON_VALUES,
  SOURCE_MAP_POLICIES,
} from './config.js'

// Built from the same constants as the TypeScript types and the validator, so
// the three cannot drift apart. Tests assert that the schema and validateConfig
// accept and reject the same inputs.
const ruleSettingsByPillar = Object.fromEntries(
  PILLARS.map((pillar) => [
    `^${pillar}/`,
    {
      enum: ['off', ...SEVERITIES.filter((severity) => isSeverityAllowedFor(pillar, severity))],
    },
  ]),
)

const BYTES = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const
const BUDGET_LIMIT = {
  type: 'object',
  additionalProperties: false,
  properties: { total: BYTES, each: BYTES },
} as const

/** JSON Schema (draft-07) for the Framework Shield configuration, e.g. for editor completion. */
export const CONFIG_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'Framework Shield configuration',
  type: 'object',
  additionalProperties: false,
  properties: {
    audit: {
      description: 'Run analyzers and report findings.',
      type: 'boolean',
      default: DEFAULT_CONFIG.audit,
    },
    optimize: {
      description:
        'Write optimizations to the build output. When false, optimizations are only ' +
        'reported as a dry run. Opt-in.',
      type: 'boolean',
      default: DEFAULT_CONFIG.optimize,
    },
    sourceMaps: {
      description:
        'Source map policy for the audit. Enforced by the source map analyzer. Never changes ' +
        'the build configuration. ' +
        '"hidden" does not protect .map files that are deployed publicly.',
      enum: [...SOURCE_MAP_POLICIES],
      default: DEFAULT_CONFIG.sourceMaps,
    },
    failOn: {
      description: 'Lowest severity that fails the build, or "never" to only report.',
      enum: [...FAIL_ON_VALUES],
      default: DEFAULT_CONFIG.failOn,
    },
    rules: {
      description: 'Per-rule overrides: "off" or a severity. Fingerprint rules cannot be critical.',
      type: 'object',
      propertyNames: { pattern: RULE_ID_PATTERN },
      patternProperties: ruleSettingsByPillar,
      additionalProperties: false,
      default: DEFAULT_CONFIG.rules,
    },
    budgets: {
      description:
        'Performance budgets in bytes per artifact category, checked by the budget analyzer. ' +
        'Source maps are never counted. Nothing is checked unless a limit is set.',
      type: 'object',
      additionalProperties: false,
      properties: {
        compression: {
          description: 'Size the limits apply to: raw bytes ("none"), gzip, or Brotli.',
          enum: [...BUDGET_COMPRESSIONS],
          default: 'gzip',
        },
        script: BUDGET_LIMIT,
        style: BUDGET_LIMIT,
        html: BUDGET_LIMIT,
        asset: BUDGET_LIMIT,
        all: { type: 'object', additionalProperties: false, properties: { total: BYTES } },
      },
      default: DEFAULT_CONFIG.budgets,
    },
  },
} as const
