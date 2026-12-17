import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBuildContext, createMetadataAnalyzer, resolveConfig } from '@framework-shield/core'
import type { Evidence } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

// Build evidence for the metadata analyzer on every fixture and location.
const fixturesDir = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))

const LICENSE = 'hardening/metadata-license-comment'
const COMMENT = 'hardening/metadata-comment'

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  'vue-standalone/output': [
    `${COMMENT} app.js 1:1 comments=1`,
    `${LICENSE} vue.global.prod.js 1:1 license-comments=1 version-identifiers=1`,
  ],
  'vue-standalone-dev/output': [
    `${COMMENT} app.js 1:1 comments=1`,
    `${LICENSE} vue.global.js 1:1 license-comments=1 version-identifiers=1`,
  ],
  // The compile hints and the Vue SSR markers are functional and not reported.
  'nuxt-ssr/output': [],
  'nuxt-ssr/rendered': [],
  'nuxt-generate/output': [],
  'vite-spa/output': [],
  'vite-spa-prod-devtools/output': [],
  'vite-spa-sourcemap/output': [],
  'vite-spa-sourcemap-hidden/output': [],
  'vite-spa-sourcemap-inline/output': [],
}

function measurements(evidence: readonly Evidence[] | undefined): string {
  return (evidence ?? [])
    .map((e) => (e.kind === 'measurement' ? ` ${e.metric}=${String(e.value)}` : ''))
    .join('')
}

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        walk(path)
      } else {
        files[relative(root, path).split(sep).join('/')] = readFileSync(path, 'base64')
      }
    }
  }
  walk(root)
  return files
}

describe('metadata analyzer on the fixtures', () => {
  it.each(Object.entries(EXPECTED))('%s', async (root, expected) => {
    const rootDir = join(fixturesDir, root)
    const before = snapshot(rootDir)
    const build = await createBuildContext({ rootDir })
    const { findings } = await createMetadataAnalyzer().analyze({
      build,
      config: resolveConfig({ optimize: true }),
    })

    expect(
      findings.map(
        (f) =>
          `${f.ruleId} ${f.location?.file ?? ''} ${String(f.location?.line)}:${String(f.location?.column)}${measurements(f.evidence)}`,
      ),
    ).toEqual(expected)
    for (const finding of findings) {
      expect(finding.severity).toBe('informational')
      expect(finding.remediation).toBeUndefined()
    }
    // Audit only: nothing is changed, even with optimize: true.
    expect(snapshot(rootDir)).toEqual(before)
  })

  it('tells users to keep the Vue license banner', async () => {
    const build = await createBuildContext({ rootDir: join(fixturesDir, 'vue-standalone/output') })
    const { findings } = await createMetadataAnalyzer().analyze({ build, config: resolveConfig() })

    expect(findings.find((f) => f.ruleId === LICENSE)?.message).toBe(
      '"vue.global.prod.js" starts with 1 license or copyright comment. Keep it: the license of ' +
        'the code may require it. It contains 1 version identifier.',
    )
  })
})
