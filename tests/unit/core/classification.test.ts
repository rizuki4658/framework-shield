import {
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
} from '@framework-shield/core'
import type { Confidence, Pillar, Severity } from '@framework-shield/core'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('classification types', () => {
  it('derives union types from the runtime constants', () => {
    expectTypeOf<Pillar>().toEqualTypeOf<'performance' | 'hardening' | 'fingerprint' | 'quality'>()
    expectTypeOf<Severity>().toEqualTypeOf<
      'informational' | 'low' | 'medium' | 'high' | 'critical'
    >()
    expectTypeOf<Confidence>().toEqualTypeOf<'low' | 'medium' | 'high'>()
  })
})

describe('severity ordering', () => {
  it('orders severities from least to most severe', () => {
    expect(SEVERITIES).toEqual(['informational', 'low', 'medium', 'high', 'critical'])
  })

  it('sorts ascending when used as a comparator', () => {
    const sorted = (['critical', 'informational', 'high', 'low', 'medium'] as const)
      .slice()
      .sort(compareSeverity)

    expect(sorted).toEqual(['informational', 'low', 'medium', 'high', 'critical'])
  })

  it('returns 0 for equal severities', () => {
    expect(compareSeverity('medium', 'medium')).toBe(0)
  })

  it('checks a severity against a threshold, inclusively', () => {
    expect(isSeverityAtLeast('high', 'medium')).toBe(true)
    expect(isSeverityAtLeast('medium', 'medium')).toBe(true)
    expect(isSeverityAtLeast('low', 'medium')).toBe(false)
  })
})

describe('level definitions', () => {
  it.each(SEVERITIES)('defines severity "%s" with at least one criterion', (severity) => {
    const definition = SEVERITY_DEFINITIONS[severity]

    expect(definition.summary).not.toBe('')
    expect(definition.criteria.length).toBeGreaterThan(0)
  })

  it.each(CONFIDENCES)('defines confidence "%s" with at least one criterion', (confidence) => {
    const definition = CONFIDENCE_DEFINITIONS[confidence]

    expect(definition.summary).not.toBe('')
    expect(definition.criteria.length).toBeGreaterThan(0)
  })
})

describe('type guards', () => {
  it.each(PILLARS)('accepts pillar "%s"', (pillar) => {
    expect(isPillar(pillar)).toBe(true)
  })

  it.each([undefined, null, 42, '', 'Performance', 'security'])('rejects pillar %j', (value) => {
    expect(isPillar(value)).toBe(false)
  })

  it('validates severities and confidences', () => {
    expect(isSeverity('critical')).toBe(true)
    expect(isSeverity('info')).toBe(false)
    expect(isConfidence('medium')).toBe(true)
    expect(isConfidence('certain')).toBe(false)
  })

  it('narrows unknown values', () => {
    const value: unknown = 'high'
    if (isSeverity(value)) {
      expectTypeOf(value).toEqualTypeOf<Severity>()
    }
  })
})
