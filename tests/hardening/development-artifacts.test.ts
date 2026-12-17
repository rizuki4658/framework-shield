import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createBuildContext,
  createDevelopmentArtifactAnalyzer,
  resolveConfig,
} from '@framework-shield/core'
import type { Evidence } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

// Build evidence for the development artifact analyzer on every fixture.
const fixturesDir = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  'vue-standalone-dev': [
    'hardening/vue-development-build vue.global.js high hmr-runtime-references=1 vue-warn-references=4 development-build-notices=1',
  ],
  'vite-spa-prod-devtools': [
    'hardening/vue-prod-devtools assets/index-S9EH5JQ_.js high devtools-hook-references=1 parent-component-references=1',
  ],
  'vue-standalone': [],
  'vite-spa': [],
  'vite-spa-sourcemap': [],
  'vite-spa-sourcemap-hidden': [],
  'vite-spa-sourcemap-inline': [],
  'nuxt-ssr': [],
  'nuxt-generate': [],
}

function measurements(evidence: readonly Evidence[] | undefined): string {
  return (evidence ?? [])
    .map((item) => (item.kind === 'measurement' ? ` ${item.metric}=${String(item.value)}` : ''))
    .join('')
}

describe('development artifact analyzer on the fixtures', () => {
  it.each(Object.entries(EXPECTED))('%s', async (fixture, expected) => {
    const build = await createBuildContext({ rootDir: join(fixturesDir, fixture, 'output') })
    const { findings } = await createDevelopmentArtifactAnalyzer().analyze({
      build,
      config: resolveConfig(),
    })

    expect(
      findings.map(
        (f) => `${f.ruleId} ${f.location?.file ?? ''} ${f.confidence}${measurements(f.evidence)}`,
      ),
    ).toEqual(expected)
    for (const finding of findings) {
      expect(finding.severity).toBe('medium')
    }
  })
})
