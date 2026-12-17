import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONFIDENCES,
  createBuildContext,
  createFingerprintAnalyzer,
  resolveConfig,
} from '@framework-shield/core'
import type { BuildContext, Evidence } from '@framework-shield/core'
import { beforeAll, describe, expect, it } from 'vitest'
// The catalog is internal until its public API is designed (Phase 3 STEP 6).
import { CATALOG, NOT_OBSERVED } from '../../packages/core/src/fingerprint/catalog/index.js'
import type {
  CatalogArtifactKinds,
  FixtureLocation,
  FixtureName,
} from '../../packages/core/src/fingerprint/catalog/index.js'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fixturesDir = join(repoRoot, 'tests', 'fingerprint', 'fixtures')
const FIXTURES: readonly FixtureName[] = ['vue-standalone', 'vite-spa', 'nuxt-ssr', 'nuxt-generate']

interface Manifest {
  readonly dependencies: Readonly<Record<string, string>>
}

function manifest(fixture: FixtureName): Manifest {
  return JSON.parse(readFileSync(join(fixturesDir, fixture, 'manifest.json'), 'utf8')) as Manifest
}

function countOccurrences(text: string, pattern: string): number {
  let count = 0
  for (let i = text.indexOf(pattern); i !== -1; i = text.indexOf(pattern, i + pattern.length)) {
    count += 1
  }
  return count
}

// `rendered` holds captured server responses and only exists for nuxt-ssr.
const LOCATIONS: Readonly<Record<FixtureName, readonly FixtureLocation[]>> = {
  'vue-standalone': ['output'],
  'vite-spa': ['output'],
  'nuxt-ssr': ['output', 'rendered'],
  'nuxt-generate': ['output'],
}

const builds = new Map<string, BuildContext>()
beforeAll(async () => {
  for (const fixture of FIXTURES) {
    for (const location of LOCATIONS[fixture]) {
      const rootDir = join(fixturesDir, fixture, location)
      builds.set(`${fixture}/${location}`, await createBuildContext({ rootDir }))
    }
  }
})

function buildOf(fixture: FixtureName, location: FixtureLocation): BuildContext {
  return builds.get(`${fixture}/${location}`) as BuildContext
}

/** Occurrences per `location:path`, in the artifact kinds the entry claims. */
async function scan(
  fixture: FixtureName,
  kinds: CatalogArtifactKinds,
  pattern: string,
): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  for (const location of LOCATIONS[fixture]) {
    const build = buildOf(fixture, location)
    for (const artifact of build.artifacts.filter((a) => kinds.some((k) => k === a.kind))) {
      const count = countOccurrences(await build.readText(artifact.path), pattern)
      if (count > 0) {
        result[`${location}:${artifact.path}`] = count
      }
    }
  }
  return result
}

describe('catalog structure', () => {
  it('has unique kebab-case ids and unique patterns', () => {
    const ids = CATALOG.map((entry) => entry.id)
    const patterns = CATALOG.map((entry) => entry.pattern)

    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(patterns).size).toBe(patterns.length)
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    }
  })

  it.each(CATALOG.map((entry) => [entry.id, entry] as const))(
    '%s lists every fixture exactly once and has source evidence',
    (_id, entry) => {
      const listed = [
        ...new Set(entry.observed.map((observation) => observation.fixture)),
        ...entry.notObserved.map((absence) => absence.fixture),
      ]

      expect([...listed].sort()).toEqual([...FIXTURES].sort())
      expect(entry.source.length).toBeGreaterThan(0)
      expect(CONFIDENCES).toContain(entry.confidence)
      expect(entry.pattern.length).toBeGreaterThan(0)
    },
  )

  // Provisional rule until STEP 5 defines formal criteria: a namespace alone is
  // never enough, and a plausible other origin rules out high confidence.
  it.each(CATALOG.map((entry) => [entry.id, entry] as const))(
    '%s justifies its confidence',
    (_id, entry) => {
      const { status, uniqueness, attribution, productionContext, otherOrigins } =
        entry.confidenceAssessment

      expect(status).toBe('provisional')
      for (const factor of [uniqueness, attribution, productionContext, otherOrigins]) {
        expect(factor.length).toBeGreaterThan(10)
      }
      if (otherOrigins.startsWith('Plausible')) {
        expect(entry.confidence).not.toBe('high')
      }
    },
  )

  // Source evidence must refer to the version the fixtures were built with.
  it('cites the framework versions of the fixtures', () => {
    const vue = new Set(
      FIXTURES.map((fixture) => `v${manifest(fixture).dependencies['vue'] ?? ''}`),
    )
    const nuxt = new Set(
      (['nuxt-ssr', 'nuxt-generate'] as const).map(
        (fixture) => `v${manifest(fixture).dependencies['nuxt'] ?? ''}`,
      ),
    )
    const refs = [...CATALOG, ...NOT_OBSERVED].flatMap((entry) => entry.source)

    expect(vue.size).toBe(1)
    expect(nuxt.size).toBe(1)
    for (const evidence of refs) {
      const expected = evidence.repository === 'vuejs/core' ? vue : nuxt
      expect(expected.has(evidence.ref), `${evidence.repository}@${evidence.ref}`).toBe(true)
    }
  })

  it('records rendered responses only for nuxt-ssr, and configurable defaults in the pattern', () => {
    for (const entry of CATALOG) {
      for (const observation of entry.observed) {
        expect(LOCATIONS[observation.fixture], entry.id).toContain(observation.location)
      }
      if (entry.configurable !== undefined) {
        expect(entry.pattern, entry.id).toContain(entry.configurable.defaultValue)
      }
    }
  })

  // `fixture` is our configured Nuxt buildId, not a framework fingerprint.
  it('never uses the configured build id as a signature', () => {
    for (const entry of [...CATALOG, ...NOT_OBSERVED]) {
      expect(entry.pattern.toLowerCase()).not.toContain('fixture')
    }
  })
})

describe('build evidence', () => {
  it.each(CATALOG.flatMap((entry) => FIXTURES.map((fixture) => [entry.id, fixture] as const)))(
    '%s in %s matches the fixture',
    async (id, fixture) => {
      const entry = CATALOG.find((candidate) => candidate.id === id)
      if (entry === undefined) {
        throw new Error(`unknown entry ${id}`)
      }
      const expected = Object.fromEntries(
        entry.observed
          .filter((observation) => observation.fixture === fixture)
          .map((observation) => [
            `${observation.location}:${observation.file}`,
            observation.occurrences,
          ]),
      )

      expect(await scan(fixture, entry.artifactKinds, entry.pattern)).toEqual(expected)
    },
  )

  it.each(NOT_OBSERVED.map((entry) => [entry.pattern, entry.artifactKinds[0], entry] as const))(
    '%s is not observed in any fixture %s artifact',
    async (_pattern, _kind, entry) => {
      for (const fixture of FIXTURES) {
        expect(await scan(fixture, entry.artifactKinds, entry.pattern), fixture).toEqual({})
      }
    },
  )

  // The matches must come from the frameworks, not from the playground code.
  it('does not come from the application code of the playgrounds', () => {
    const sources: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (['node_modules', 'dist', '.nuxt', '.output'].includes(name)) {
          continue
        }
        if (statSync(path).isDirectory()) {
          walk(path)
        } else {
          sources.push(path)
        }
      }
    }
    walk(join(repoRoot, 'playground'))
    expect(sources.length).toBeGreaterThan(10)

    for (const path of sources) {
      const text = readFileSync(path, 'utf8')
      for (const entry of [...CATALOG, ...NOT_OBSERVED]) {
        expect(text.includes(entry.pattern), `${entry.pattern} in ${path}`).toBe(false)
      }
    }
  })
})

describe('fingerprint engine', () => {
  // A provisional rule for this test only: rules, severities, and
  // runtimeRequired are decided in Phase 3 STEP 5.
  const analyzer = createFingerprintAnalyzer({
    id: 'catalog-test',
    required: true,
    rules: [
      {
        id: 'fingerprint/catalog-test',
        pillar: 'fingerprint',
        title: 'Catalog test',
        description: 'Provisional rule for testing the catalog.',
        defaultSeverity: 'informational',
      },
    ],
    signatures: CATALOG.map((entry) => ({
      id: entry.id,
      ruleId: 'fingerprint/catalog-test' as const,
      description: entry.description,
      artifactKinds: entry.artifactKinds,
      pattern: entry.pattern,
      confidence: entry.confidence,
      runtimeRequired: true as const,
    })),
  })

  function measurement(evidence: readonly Evidence[] | undefined, metric: string): number {
    const item = evidence?.find((e) => e.kind === 'measurement' && e.metric === metric)
    return item?.kind === 'measurement' ? item.value : 0
  }

  it.each(FIXTURES.map((fixture) => [fixture] as const))(
    'reports the catalogued counts for %s',
    async (fixture) => {
      // Each location is a separate build root, so the counts are summed.
      const actual: Record<string, [number, number]> = {}
      for (const location of LOCATIONS[fixture]) {
        const { findings } = await analyzer.analyze({
          build: buildOf(fixture, location),
          config: resolveConfig(),
        })
        for (const finding of findings) {
          const id = /^Signature "([^"]+)"/.exec(finding.message)?.[1] ?? finding.message
          const [files, occurrences] = actual[id] ?? [0, 0]
          actual[id] = [
            files + measurement(finding.evidence, 'files'),
            occurrences + measurement(finding.evidence, 'occurrences'),
          ]
        }
      }
      const expected = Object.fromEntries(
        CATALOG.flatMap((entry) => {
          const observations = entry.observed.filter((o) => o.fixture === fixture)
          return observations.length === 0
            ? []
            : [
                [
                  entry.id,
                  [observations.length, observations.reduce((n, o) => n + o.occurrences, 0)],
                ],
              ]
        }),
      )
      expect(actual).toEqual(expected)
    },
  )
})
