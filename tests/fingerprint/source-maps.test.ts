import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBuildContext } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
import { SOURCE_MAP_DEFAULTS } from './baseline.js'

// Source map analysis belongs to Production Hardening, which has no analyzer
// yet (see docs/source-maps.md). These tests only establish the baseline:
// with default settings, the fixtures contain no source maps, so the
// fingerprint catalog makes no source map claims.

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fixturesDir = join(repoRoot, 'tests', 'fingerprint', 'fixtures')

const ROOTS = [
  'vue-standalone/output',
  'vite-spa/output',
  'nuxt-ssr/output',
  'nuxt-ssr/rendered',
  'nuxt-generate/output',
]

describe('source map baseline', () => {
  it.each(ROOTS)('%s contains no source map files or references', async (root) => {
    const build = await createBuildContext({ rootDir: join(fixturesDir, root) })

    expect(build.artifacts.filter((artifact) => artifact.kind === 'sourcemap')).toEqual([])
    for (const artifact of build.artifacts.filter((a) => a.kind !== 'asset')) {
      expect(await build.readText(artifact.path), artifact.path).not.toContain('sourceMappingURL')
    }
  })

  // The baseline only holds because the playgrounds keep the defaults.
  it.each(['playground/vite/vite.config.mjs', 'playground/nuxt/nuxt.config.ts'])(
    '%s does not configure source maps',
    (path) => {
      expect(readFileSync(join(repoRoot, path), 'utf8').toLowerCase()).not.toContain('sourcemap')
    },
  )

  it('cites the tool versions of the fixtures', () => {
    const versions: Record<string, string> = {
      'vitejs/vite': readManifestVersion('vite-spa', 'vite'),
      'nuxt/nuxt': readManifestVersion('nuxt-ssr', 'nuxt'),
    }

    for (const evidence of SOURCE_MAP_DEFAULTS) {
      expect(evidence.ref).toBe(`v${versions[evidence.repository] ?? ''}`)
    }
  })
})

function readManifestVersion(fixture: string, dependency: string): string {
  const manifest = JSON.parse(
    readFileSync(join(fixturesDir, fixture, 'manifest.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }
  return manifest.dependencies[dependency] ?? ''
}
