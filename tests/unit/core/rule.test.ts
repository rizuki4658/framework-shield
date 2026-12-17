import { isRuleId } from '@framework-shield/core'
import type { RuleId, RuleMetadata } from '@framework-shield/core'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('isRuleId', () => {
  it.each([
    'hardening/exposed-source-map',
    'performance/bundle-budget',
    'fingerprint/vue-devtools-hook',
    'quality/stale-artifact',
    'quality/es2020',
  ])('accepts %s', (value) => {
    expect(isRuleId(value)).toBe(true)
  })

  it.each([
    ['missing separator', 'qualityx'],
    ['empty name', 'hardening/'],
    ['unknown pillar', 'security/exposed-source-map'],
    ['uppercase pillar', 'Hardening/exposed-source-map'],
    ['uppercase name', 'hardening/Exposed'],
    ['double hyphen', 'hardening/exposed--map'],
    ['trailing hyphen', 'hardening/exposed-'],
    ['nested path', 'hardening/source/map'],
    ['non-string', 42],
  ])('rejects %s', (_case, value) => {
    expect(isRuleId(value)).toBe(false)
  })

  it('narrows unknown values to RuleId', () => {
    const value: unknown = 'quality/stale-artifact'
    if (isRuleId(value)) {
      expectTypeOf(value).toEqualTypeOf<RuleId>()
    }
  })
})

describe('RuleMetadata', () => {
  it('accepts an id that matches the pillar', () => {
    const rule: RuleMetadata = {
      id: 'hardening/exposed-source-map',
      pillar: 'hardening',
      title: 'Exposed source map',
      description: 'A source map is served alongside production JavaScript.',
      defaultSeverity: 'high',
    }

    expect(rule.id.startsWith(`${rule.pillar}/`)).toBe(true)
  })

  it('rejects an id that does not match the pillar', () => {
    // @ts-expect-error -- id prefix must match the pillar
    const rule: RuleMetadata = {
      id: 'performance/exposed-source-map',
      pillar: 'hardening',
      title: 'Mismatched rule',
      description: 'Should not compile.',
      defaultSeverity: 'high',
    }

    expect(rule.pillar).toBe('hardening')
  })
})
