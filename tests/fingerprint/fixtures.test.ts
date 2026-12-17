import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const fixturesDir = fileURLToPath(new URL('fixtures/', import.meta.url))

interface Manifest {
  readonly fixture: string
  readonly dependencies: Readonly<Record<string, string>>
  readonly generator: Readonly<Record<string, string>>
  readonly volatile: readonly { readonly files: readonly string[]; readonly source: string }[]
  readonly files: readonly {
    readonly path: string
    readonly size: number
    readonly sha256: string
  }[]
}

function listFiles(dir: string): string[] {
  const files: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(path)
      } else {
        files.push(relative(dir, path).split(sep).join('/'))
      }
    }
  }
  walk(dir)
  return files.sort()
}

const FIXTURES = [
  'nuxt-generate',
  'nuxt-ssr',
  'vite-spa',
  // Phase 4 variants, for Production Hardening and measurements.
  'vite-spa-prod-devtools',
  'vite-spa-sourcemap',
  'vite-spa-sourcemap-hidden',
  'vite-spa-sourcemap-inline',
  'vue-standalone',
  'vue-standalone-dev',
]

describe('fingerprint fixtures', () => {
  it('contain exactly the expected fixtures', () => {
    expect(readdirSync(fixturesDir).sort()).toEqual(FIXTURES)
  })

  // Detects hand edits and line ending conversion. Regenerate fixtures with
  // `pnpm fixtures:update` instead of editing them; see docs/fixtures.md.
  describe.each(FIXTURES)('%s', (name) => {
    const dir = join(fixturesDir, name)
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest

    it('matches its manifest file by file', () => {
      expect(manifest.fixture).toBe(name)
      expect(listFiles(dir).filter((path) => path !== 'manifest.json')).toEqual(
        manifest.files.map((file) => file.path),
      )
      for (const file of manifest.files) {
        const content = readFileSync(join(dir, file.path))
        expect({ path: file.path, size: content.length }).toEqual({
          path: file.path,
          size: file.size,
        })
        expect(createHash('sha256').update(content).digest('hex'), file.path).toBe(file.sha256)
      }
    })

    it('records the toolchain and pinned dependency versions', () => {
      expect(Object.keys(manifest.generator)).toEqual([
        'node',
        'pnpm',
        'platform',
        'lockfileSha256',
      ])
      expect(Object.values(manifest.dependencies).length).toBeGreaterThan(0)
      for (const version of Object.values(manifest.dependencies)) {
        expect(version).toMatch(/^\d+\.\d+\.\d+$/)
      }
    })

    it('documents the source of every volatile file', () => {
      const paths = new Set(manifest.files.map((file) => file.path))
      for (const entry of manifest.volatile) {
        expect(entry.source).not.toBe('')
        for (const file of entry.files) {
          expect(paths.has(file), file).toBe(true)
        }
      }
    })
  })
})
