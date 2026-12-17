import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBuildContext, createSourceMapAnalyzer, resolveConfig } from '@framework-shield/core'
import type { Evidence, SourceMapPolicy } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

// Build evidence for the source map analyzer: every fixture under every
// policy. The Vite variants are the only fixtures with source maps; Nuxt
// source map behavior is not covered by committed fixtures (see
// docs/source-maps.md).
const fixturesDir = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))

const SOURCEMAP_JS = 'assets/index-D1eu51MO.js'
const HIDDEN_MAP = 'assets/index-DyiyU32g.js.map'
const INLINE_JS = 'assets/index-CTdBbw5a.js'

type Expected = Readonly<Record<SourceMapPolicy, readonly string[]>>

const NONE: Expected = { hidden: [], forbid: [], allow: [] }

// Every map embeds the original source of all 7 of its sources.
const EXPECTED: Readonly<Record<string, Expected>> = {
  'vue-standalone': NONE,
  'vue-standalone-dev': NONE,
  'vite-spa': NONE,
  'vite-spa-prod-devtools': NONE,
  'nuxt-ssr': NONE,
  'nuxt-generate': NONE,
  'vite-spa-sourcemap': {
    hidden: [
      `hardening/source-map-policy ${SOURCEMAP_JS}`,
      `hardening/source-map-embedded-source ${SOURCEMAP_JS}.map 7`,
    ],
    forbid: [
      `hardening/source-map-policy ${SOURCEMAP_JS}.map`,
      `hardening/source-map-embedded-source ${SOURCEMAP_JS}.map 7`,
    ],
    allow: [
      `hardening/source-map-present ${SOURCEMAP_JS}.map`,
      `hardening/source-map-embedded-source ${SOURCEMAP_JS}.map 7`,
    ],
  },
  'vite-spa-sourcemap-hidden': {
    hidden: [
      `hardening/source-map-present ${HIDDEN_MAP}`,
      `hardening/source-map-embedded-source ${HIDDEN_MAP} 7`,
    ],
    forbid: [
      `hardening/source-map-policy ${HIDDEN_MAP}`,
      `hardening/source-map-embedded-source ${HIDDEN_MAP} 7`,
    ],
    allow: [
      `hardening/source-map-present ${HIDDEN_MAP}`,
      `hardening/source-map-embedded-source ${HIDDEN_MAP} 7`,
    ],
  },
  'vite-spa-sourcemap-inline': {
    hidden: [
      `hardening/source-map-policy ${INLINE_JS}`,
      `hardening/source-map-embedded-source ${INLINE_JS} 7`,
    ],
    forbid: [
      `hardening/source-map-policy ${INLINE_JS}`,
      `hardening/source-map-embedded-source ${INLINE_JS} 7`,
    ],
    allow: [
      `hardening/source-map-present ${INLINE_JS}`,
      `hardening/source-map-embedded-source ${INLINE_JS} 7`,
    ],
  },
}

function count(evidence: readonly Evidence[] | undefined): string {
  const measurement = evidence?.find((item) => item.kind === 'measurement')
  return measurement?.kind === 'measurement' ? ` ${String(measurement.value)}` : ''
}

describe('source map analyzer on the fixtures', () => {
  it.each(
    Object.entries(EXPECTED).flatMap(([fixture, expected]) =>
      (['hidden', 'forbid', 'allow'] as const).map(
        (policy) => [fixture, policy, expected[policy]] as const,
      ),
    ),
  )('%s under %s', async (fixture, policy, expected) => {
    const build = await createBuildContext({ rootDir: join(fixturesDir, fixture, 'output') })
    const { findings, diagnostics } = await createSourceMapAnalyzer().analyze({
      build,
      config: resolveConfig({ sourceMaps: policy }),
    })

    expect(
      findings.map((f) => `${f.ruleId} ${f.location?.file ?? ''}${count(f.evidence)}`),
    ).toEqual(expected)
    // No fixture contains absolute build paths, and every map parses.
    expect(findings.some((f) => f.ruleId === 'hardening/source-map-local-path')).toBe(false)
    expect(diagnostics).toEqual([])
  })
})
