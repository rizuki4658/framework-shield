import { createAnalyzerRegistry } from '@framework-shield/core'
import type { Analyzer, RuleMetadata } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

function rule(id: RuleMetadata['id'], overrides: Partial<RuleMetadata> = {}): RuleMetadata {
  const pillar = id.slice(0, id.indexOf('/')) as RuleMetadata['pillar']
  return {
    id,
    pillar,
    title: id,
    description: `Rule ${id}.`,
    defaultSeverity: 'medium',
    ...overrides,
  } as RuleMetadata
}

function analyzer(id: string, rules: readonly RuleMetadata[]): Analyzer {
  return {
    id,
    required: true,
    rules,
    analyze: () => Promise.resolve({ findings: [] }),
  }
}

describe('createAnalyzerRegistry', () => {
  it('keeps analyzers and rules in registration order', () => {
    const registry = createAnalyzerRegistry([
      analyzer('source-maps', [rule('hardening/exposed-source-map')]),
      analyzer('vue-runtime', [rule('fingerprint/vue-runtime'), rule('fingerprint/vue-version')]),
    ])

    expect(registry.analyzers.map((a) => a.id)).toEqual(['source-maps', 'vue-runtime'])
    expect(registry.rules.map((r) => r.id)).toEqual([
      'hardening/exposed-source-map',
      'fingerprint/vue-runtime',
      'fingerprint/vue-version',
    ])
  })

  it('looks up rules by id', () => {
    const sourceMapRule = rule('hardening/exposed-source-map')
    const registry = createAnalyzerRegistry([analyzer('source-maps', [sourceMapRule])])

    expect(registry.getRule('hardening/exposed-source-map')).toBe(sourceMapRule)
    expect(registry.getRule('hardening/unknown')).toBeUndefined()
  })

  it('accepts an empty list', () => {
    expect(createAnalyzerRegistry([]).analyzers).toEqual([])
  })

  it('is immutable and independent of the input array', () => {
    const analyzers = [analyzer('source-maps', [rule('hardening/exposed-source-map')])]
    const registry = createAnalyzerRegistry(analyzers)
    analyzers.push(analyzer('other', [rule('quality/other')]))

    expect(registry.analyzers).toHaveLength(1)
    expect(Object.isFrozen(registry)).toBe(true)
    expect(Object.isFrozen(registry.analyzers)).toBe(true)
    expect(Object.isFrozen(registry.rules)).toBe(true)
  })

  it.each<[string, Analyzer[], string]>([
    [
      'duplicate analyzer ids',
      [
        analyzer('source-maps', [rule('hardening/a')]),
        analyzer('source-maps', [rule('hardening/b')]),
      ],
      'duplicate analyzer id "source-maps"',
    ],
    [
      'duplicate rule ids across analyzers',
      [analyzer('one', [rule('hardening/a')]), analyzer('two', [rule('hardening/a')])],
      'analyzer "two": duplicate rule id "hardening/a"',
    ],
    [
      'analyzer ids that are not kebab-case',
      [analyzer('SourceMaps', [rule('hardening/a')])],
      'analyzer id "SourceMaps" must be kebab-case',
    ],
    ['analyzers without rules', [analyzer('empty', [])], 'analyzer "empty" declares no rules'],
    [
      'invalid rule ids',
      [analyzer('one', [rule('hardening/Not_Valid')])],
      'analyzer "one": invalid rule id "hardening/Not_Valid"',
    ],
    [
      'rules whose pillar does not match the id',
      [analyzer('one', [rule('hardening/a', { pillar: 'quality' })])],
      'analyzer "one": rule "hardening/a" does not match its pillar "quality"',
    ],
    [
      'critical default severity for fingerprint rules',
      [analyzer('one', [rule('fingerprint/a', { defaultSeverity: 'critical' })])],
      'analyzer "one": rule "fingerprint/a" has an invalid default severity "critical"',
    ],
  ])('rejects %s', (_case, analyzers, problem) => {
    expect(() => createAnalyzerRegistry(analyzers)).toThrow(problem)
  })

  it('reports every problem at once', () => {
    expect(() => createAnalyzerRegistry([analyzer('Bad', []), analyzer('Bad', [])])).toThrow(
      [
        'Invalid analyzer registry:',
        '  - analyzer id "Bad" must be kebab-case',
        '  - analyzer "Bad" declares no rules',
        '  - analyzer id "Bad" must be kebab-case',
        '  - duplicate analyzer id "Bad"',
        '  - analyzer "Bad" declares no rules',
      ].join('\n'),
    )
  })
})
