import { redact } from '@framework-shield/core'
import type { Evidence, Finding } from '@framework-shield/core'
import { describe, expect, expectTypeOf, it } from 'vitest'

function describeEvidence(evidence: Evidence): string {
  switch (evidence.kind) {
    case 'snippet':
      return `snippet: ${evidence.text}`
    case 'measurement':
      return `${evidence.metric}: ${String(evidence.value)} ${evidence.unit}`
    case 'artifact':
      return `artifact: ${evidence.path}`
    default: {
      // Fails to compile if a new Evidence kind is added without handling it.
      const exhaustive: never = evidence
      return exhaustive
    }
  }
}

const finding: Finding = {
  ruleId: 'hardening/exposed-source-map',
  pillar: 'hardening',
  severity: 'high',
  confidence: 'high',
  message: 'A source map is served alongside production JavaScript.',
  location: { file: 'assets/index-a1b2.js', line: 1, column: 1 },
  evidence: [
    { kind: 'artifact', path: 'assets/index-a1b2.js.map' },
    { kind: 'snippet', text: redact('//# sourceMappingURL=index-a1b2.js.map') },
    { kind: 'measurement', metric: 'source-map-size', value: 52_000, unit: 'bytes' },
  ],
  remediation: { summary: 'Disable source maps or do not deploy them.', safety: 'review' },
}

describe('Finding', () => {
  it('narrows evidence by kind', () => {
    expect(finding.evidence?.map(describeEvidence)).toEqual([
      'artifact: assets/index-a1b2.js.map',
      'snippet: //# sourceMappingURL=index-a1b2.js.map',
      'source-map-size: 52000 bytes',
    ])
  })

  it('narrows ruleId by pillar', () => {
    function hardeningRuleId(value: Finding): string | undefined {
      if (value.pillar === 'hardening') {
        expectTypeOf(value.ruleId).toEqualTypeOf<`hardening/${string}`>()
        return value.ruleId
      }
      return undefined
    }

    expect(hardeningRuleId(finding)).toBe('hardening/exposed-source-map')
  })

  it('rejects a ruleId that does not match the pillar', () => {
    // @ts-expect-error -- ruleId prefix must match the pillar
    const mismatched: Finding = {
      ruleId: 'performance/exposed-source-map',
      pillar: 'hardening',
      severity: 'high',
      confidence: 'high',
      message: 'Should not compile.',
    }

    expect(mismatched.pillar).toBe('hardening')
  })

  it('never allows critical fingerprint findings', () => {
    // @ts-expect-error -- fingerprint findings are capped at high
    const critical: Finding = {
      ruleId: 'fingerprint/vue-runtime',
      pillar: 'fingerprint',
      severity: 'critical',
      confidence: 'high',
      message: 'Should not compile.',
    }

    expect(critical.pillar).toBe('fingerprint')
  })

  it('requires snippet evidence to be redacted', () => {
    const evidence: Evidence = {
      kind: 'snippet',
      // @ts-expect-error -- snippet text must come from redact()
      text: 'api_key=sk_live_123',
    }

    expect(evidence.kind).toBe('snippet')
  })

  it('is read-only', () => {
    const copy: Finding = { ...finding }

    // @ts-expect-error -- findings are immutable
    copy.severity = 'low'

    expect(copy.severity).toBe('low')
  })
})
