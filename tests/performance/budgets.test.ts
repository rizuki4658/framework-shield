import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import {
  createBudgetAnalyzer,
  createBuildContext,
  measureBundle,
  resolveConfig,
} from '@framework-shield/core'
import type { BudgetCompression } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'

// Sizes are recalculated here from the fixture files with zlib, independently
// of core and of measurements/baseline.json.
const fixturesDir = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))

const FIXTURES = ['vue-standalone', 'vite-spa', 'nuxt-ssr', 'nuxt-generate', 'vite-spa-sourcemap']

const CATEGORY: Readonly<Record<string, string>> = {
  '.js': 'script',
  '.mjs': 'script',
  '.cjs': 'script',
  '.css': 'style',
  '.html': 'html',
  '.htm': 'html',
  '.svg': 'asset',
  '.png': 'asset',
}

function files(root: string): string[] {
  const result: string[] = []
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        walk(path)
      } else {
        result.push(relative(root, path).split(sep).join('/'))
      }
    }
  }
  walk(root)
  return result
}

function size(bytes: Buffer, compression: BudgetCompression): number {
  if (compression === 'none') {
    return bytes.length
  }
  if (compression === 'gzip') {
    return gzipSync(bytes, { level: 9 }).length
  }
  return brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 11,
    },
  }).length
}

function expected(fixture: string, compression: BudgetCompression) {
  const root = join(fixturesDir, fixture, 'output')
  return files(root)
    .filter((path) => !path.endsWith('.map'))
    .map((path) => ({
      path,
      category: CATEGORY[extname(path)] ?? 'other',
      size: size(readFileSync(join(root, path)), compression),
    }))
}

describe('measureBundle on the fixtures', () => {
  it.each(
    FIXTURES.flatMap((f) => (['none', 'gzip', 'brotli'] as const).map((c) => [f, c] as const)),
  )('%s with %s sizes matches a direct measurement', async (fixture, compression) => {
    const build = await createBuildContext({ rootDir: join(fixturesDir, fixture, 'output') })
    const result = await measureBundle(build, { compression })
    const direct = expected(fixture, compression)

    expect(
      result.artifacts.map((a) => ({
        path: a.path,
        category: a.category,
        size: compression === 'none' ? a.raw : a.compressed,
      })),
    ).toEqual([...direct].sort((a, b) => (a.path < b.path ? -1 : 1)))
    expect(compression === 'none' ? result.all.raw : result.all.compressed).toBe(
      direct.reduce((n, a) => n + a.size, 0),
    )
  })
})

describe('budgets on the fixtures', () => {
  async function check(fixture: string, budgets: object) {
    const build = await createBuildContext({ rootDir: join(fixturesDir, fixture, 'output') })
    const { findings } = await createBudgetAnalyzer().analyze({
      build,
      config: resolveConfig({ budgets }),
    })
    return findings
  }

  it.each(FIXTURES)('%s: the script total is checked at the exact boundary', async (fixture) => {
    const total = expected(fixture, 'gzip')
      .filter((a) => a.category === 'script')
      .reduce((n, a) => n + a.size, 0)

    expect(await check(fixture, { script: { total } })).toEqual([])
    expect(await check(fixture, { script: { total: total - 1 } })).toHaveLength(1)
  })

  it('excludes the source map of vite-spa-sourcemap from all.total', async () => {
    const all = expected('vite-spa-sourcemap', 'none').reduce((n, a) => n + a.size, 0)
    const withMap = files(join(fixturesDir, 'vite-spa-sourcemap', 'output')).length

    expect(withMap).toBe(4)
    expect(await check('vite-spa-sourcemap', { compression: 'none', all: { total: all } })).toEqual(
      [],
    )
  })

  it('aggregates the six Nuxt chunks over a small each limit', async () => {
    const [finding] = await check('nuxt-ssr', { script: { each: 100 } })

    expect(finding?.message).toBe(
      '6 script artifacts are over the per-artifact budget of 100 gzip bytes; the 5 largest are listed.',
    )
    expect(finding?.evidence?.filter((e) => e.kind === 'artifact')).toHaveLength(5)
  })
})
