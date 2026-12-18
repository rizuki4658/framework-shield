import { createDefaultAnalyzerRegistry } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

describe('createDefaultAnalyzerRegistry', () => {
  it('registers the five analyzers with their default required', () => {
    expect(createDefaultAnalyzerRegistry().analyzers.map((a) => [a.id, a.required])).toEqual([
      ['framework-fingerprint', false],
      ['source-maps', true],
      ['development-artifacts', true],
      ['budgets', true],
      ['metadata', false],
    ])
  })

  it('creates a new registry each time', () => {
    expect(createDefaultAnalyzerRegistry()).not.toBe(createDefaultAnalyzerRegistry())
  })
})
