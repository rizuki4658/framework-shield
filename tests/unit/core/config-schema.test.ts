import { CONFIG_SCHEMA, DEFAULT_CONFIG, validateConfig } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import { Ajv } from 'ajv'
import { describe, expect, expectTypeOf, it } from 'vitest'

const validateWithSchema = new Ajv({ strict: true }).compile(CONFIG_SCHEMA)

describe('CONFIG_SCHEMA', () => {
  it('is a valid draft-07 schema in Ajv strict mode', () => {
    expect(validateWithSchema).toBeTypeOf('function')
  })

  it('declares the same options as the TypeScript types', () => {
    expectTypeOf<keyof typeof CONFIG_SCHEMA.properties>().toEqualTypeOf<
      keyof FrameworkShieldConfig
    >()
    expect(Object.keys(CONFIG_SCHEMA.properties)).toEqual(Object.keys(DEFAULT_CONFIG))
  })

  it('documents the same defaults as DEFAULT_CONFIG', () => {
    const defaults = Object.fromEntries(
      Object.entries(CONFIG_SCHEMA.properties).map(([key, property]) => [key, property.default]),
    )

    expect(defaults).toEqual(DEFAULT_CONFIG)
  })

  // JSON-representable inputs only: the schema cannot express `undefined`.
  it.each([
    ['empty', {}],
    ['all options', { audit: false, optimize: true, sourceMaps: 'forbid', failOn: 'never' }],
    ['rule off', { rules: { 'hardening/exposed-source-map': 'off' } }],
    ['fingerprint high', { rules: { 'fingerprint/vue-runtime': 'high' } }],
    ['hardening critical', { rules: { 'hardening/exposed-source-map': 'critical' } }],
    ['fingerprint critical', { rules: { 'fingerprint/vue-runtime': 'critical' } }],
    ['unknown option', { sourcemap: false }],
    ['wrong type', { audit: 'yes' }],
    ['unknown policy', { sourceMaps: 'hiden' }],
    ['unknown failOn', { failOn: 'Critical' }],
    ['invalid rule id', { rules: { 'Hardening/Exposed': 'off' } }],
    ['rule id without name', { rules: { 'hardening/': 'off' } }],
    ['invalid rule setting', { rules: { 'quality/stale-artifact': 'of' } }],
    ['rules as array', { rules: [] }],
    ['root array', []],
    ['root null', null],
    ['root string', 'audit'],
  ])('agrees with validateConfig: %s', (_case, input) => {
    expect(validateWithSchema(input)).toBe(validateConfig(input).ok)
  })
})
