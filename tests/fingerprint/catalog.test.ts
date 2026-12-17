import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONFIDENCES,
  createBuildContext,
  createFrameworkFingerprintAnalyzer,
  FINGERPRINT_CATALOG,
  resolveConfig,
  summarizeFrameworks,
} from '@framework-shield/core'
import type { BuildContext, Evidence, Finding } from '@framework-shield/core'
import { beforeAll, describe, expect, it } from 'vitest'
import { memoryBuild } from '../unit/helpers/memory-build.js'
import { EVIDENCE, NOT_OBSERVED } from './evidence/index.js'
import type {
  CatalogArtifactKinds,
  EvidenceRecord,
  SourceEvidence,
  FixtureLocation,
  FixtureName,
} from './evidence/index.js'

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

function classificationSources(entry: EvidenceRecord): readonly SourceEvidence[] {
  return entry.classification.category === 'unclassified' ? [] : entry.classification.source
}

/** Findings of the public analyzer over every location of a fixture. */
async function findingsOf(fixture: FixtureName): Promise<Finding[]> {
  const analyzer = createFrameworkFingerprintAnalyzer()
  const findings: Finding[] = []
  for (const location of LOCATIONS[fixture]) {
    const output = await analyzer.analyze({
      build: buildOf(fixture, location),
      config: resolveConfig(),
    })
    findings.push(...output.findings)
  }
  return findings
}

describe('catalog and evidence', () => {
  it('have the same entries in the same order', () => {
    expect(EVIDENCE.map((record) => record.id)).toEqual(FINGERPRINT_CATALOG.map((e) => e.id))
  })

  // The published metadata must state exactly what the evidence supports.
  it.each(FINGERPRINT_CATALOG.map((entry) => [entry.id, entry] as const))(
    '%s matches its evidence',
    (id, entry) => {
      const record = EVIDENCE.find((candidate) => candidate.id === id)
      if (record === undefined) {
        throw new Error(`no evidence for ${id}`)
      }

      expect(entry).toEqual({
        id: record.id,
        ruleId: `fingerprint/${record.id}`,
        framework: record.framework,
        title: record.title,
        description: record.description,
        artifactKinds: [...record.artifactKinds],
        confidence: record.confidence,
        category: record.classification.category,
        categoryRationale: record.classification.rationale,
        severity: record.severity.level,
        ...(record.configurable === undefined ? {} : { configurable: record.configurable }),
        verifiedWith: verifiedWith(record),
      })
    },
  )

  // The pattern is not public, so this proves that the analyzer searches for
  // exactly the evidence pattern e: it must match e once, and neither e without
  // its first nor without its last character. Any other pattern that matches
  // e is a proper substring of e, so it would match one of the two.
  it.each(EVIDENCE.map((record) => [record.id, record] as const))(
    'the analyzer searches for exactly the evidence pattern of %s',
    async (_id, record) => {
      const kind = record.artifactKinds[0]
      const extension = kind === 'html' ? 'html' : 'js'
      const build = memoryBuild([
        { path: `exact.${extension}`, kind, content: record.pattern },
        { path: `without-first.${extension}`, kind, content: record.pattern.slice(1) },
        { path: `without-last.${extension}`, kind, content: record.pattern.slice(0, -1) },
      ])
      const { findings } = await createFrameworkFingerprintAnalyzer().analyze({
        build,
        config: resolveConfig(),
      })
      const finding = findings.find((f) => f.ruleId === `fingerprint/${record.id}`)

      expect(finding?.evidence).toEqual([
        { kind: 'measurement', metric: 'files', value: 1, unit: 'count' },
        { kind: 'measurement', metric: 'occurrences', value: 1, unit: 'count' },
        {
          kind: 'snippet',
          text: record.pattern,
          location: { file: `exact.${extension}`, line: 1, column: 1 },
        },
      ])
    },
  )

  it('publishes metadata only: no pattern, and immutable', () => {
    for (const entry of FINGERPRINT_CATALOG) {
      expect(Object.keys(entry)).not.toContain('pattern')
      expect(Object.isFrozen(entry)).toBe(true)
      expect(Object.isFrozen(entry.verifiedWith)).toBe(true)
    }
    expect(Object.isFrozen(FINGERPRINT_CATALOG)).toBe(true)
  })
})

/** Framework versions of the fixtures in which the record observed its signature. */
function verifiedWith(record: EvidenceRecord): Record<string, string> {
  const versions: Record<string, string> = {}
  for (const { fixture } of record.observed) {
    for (const framework of ['vue', 'nuxt'] as const) {
      const version = manifest(fixture).dependencies[framework]
      if (version !== undefined) {
        versions[framework] = version
      }
    }
  }
  return versions
}

describe('catalog structure', () => {
  it('has unique kebab-case ids and unique patterns', () => {
    const ids = EVIDENCE.map((entry) => entry.id)
    const patterns = EVIDENCE.map((entry) => entry.pattern)

    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(patterns).size).toBe(patterns.length)
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    }
  })

  it.each(EVIDENCE.map((entry) => [entry.id, entry] as const))(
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

  // A namespace alone is never enough: a plausible other origin rules out high
  // confidence, and a generic literal is low.
  it.each(EVIDENCE.map((entry) => [entry.id, entry] as const))(
    '%s justifies its confidence',
    (_id, entry) => {
      const { status, uniqueness, attribution, productionContext, otherOrigins } =
        entry.confidenceAssessment

      expect(status).toBe('assessed')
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
    const refs = [...EVIDENCE, ...NOT_OBSERVED].flatMap((entry) => entry.source)
    refs.push(...EVIDENCE.flatMap(classificationSources))

    expect(vue.size).toBe(1)
    expect(nuxt.size).toBe(1)
    for (const evidence of refs) {
      const expected = evidence.repository === 'vuejs/core' ? vue : nuxt
      expect(expected.has(evidence.ref), `${evidence.repository}@${evidence.ref}`).toBe(true)
    }
  })

  it('records rendered responses only for nuxt-ssr, and configurable defaults in the pattern', () => {
    for (const entry of EVIDENCE) {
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
    for (const entry of [...EVIDENCE, ...NOT_OBSERVED]) {
      expect(entry.pattern.toLowerCase()).not.toContain('fixture')
    }
  })
})

describe('build evidence', () => {
  it.each(EVIDENCE.flatMap((entry) => FIXTURES.map((fixture) => [entry.id, fixture] as const)))(
    '%s in %s matches the fixture',
    async (id, fixture) => {
      const entry = EVIDENCE.find((candidate) => candidate.id === id)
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
        // Build output, not application code.
        if (
          ['node_modules', 'dist', 'dist-dev', 'dist-variants', '.nuxt', '.output'].includes(name)
        ) {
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
      for (const entry of [...EVIDENCE, ...NOT_OBSERVED]) {
        expect(text.includes(entry.pattern), `${entry.pattern} in ${path}`).toBe(false)
      }
    }
  })
})

describe('fingerprint engine', () => {
  // The published analyzer must find exactly what the evidence records, which
  // also ties its internal patterns to the evidence.
  const analyzer = createFrameworkFingerprintAnalyzer()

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
          const id = finding.ruleId.slice('fingerprint/'.length)
          const [files, occurrences] = actual[id] ?? [0, 0]
          actual[id] = [
            files + measurement(finding.evidence, 'files'),
            occurrences + measurement(finding.evidence, 'occurrences'),
          ]
        }
      }
      const expected = Object.fromEntries(
        EVIDENCE.flatMap((entry) => {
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

describe('classification', () => {
  it('uses only the categories the evidence supports', () => {
    const categories = Object.fromEntries(
      EVIDENCE.map((entry) => [entry.id, entry.classification.category]),
    )

    // Removal without breaking functionality needs a functional (browser)
    // test, which Phase 3 does not have, so nothing is build-removable yet.
    expect(Object.values(categories)).not.toContain('build-removable')
    // Decided in review: configurable or build-approach evidence is not
    // functional proof.
    expect(categories['nuxt-root-element']).toBe('unclassified')
    expect(categories['nuxt-teleport-element']).toBe('unclassified')
    expect(categories['vue-compiler-error-reference']).toBe('unclassified')
  })

  it.each(EVIDENCE.map((entry) => [entry.id, entry] as const))(
    '%s explains its category',
    (_id, entry) => {
      expect(entry.classification.rationale.length).toBeGreaterThan(20)
      if (entry.classification.category !== 'unclassified') {
        expect(entry.classification.source.length).toBeGreaterThan(0)
      }
    },
  )

  it.each(
    EVIDENCE.flatMap((entry) =>
      entry.classification.category !== 'unclassified' && entry.classification.build !== undefined
        ? FIXTURES.map((fixture) => [entry.id, fixture, entry.classification] as const)
        : [],
    ),
  )('supporting build evidence of %s matches %s', async (_id, fixture, classification) => {
    const build = 'build' in classification ? classification.build : undefined
    if (build === undefined) {
      throw new Error('no supporting build evidence')
    }
    const expected = Object.fromEntries(
      build.observed
        .filter((observation) => observation.fixture === fixture)
        .map((observation) => [
          `${observation.location}:${observation.file}`,
          observation.occurrences,
        ]),
    )

    expect(await scan(fixture, build.artifactKinds, build.pattern)).toEqual(expected)
  })
})

describe('severity', () => {
  it.each(EVIDENCE.map((entry) => [entry.id, entry] as const))(
    '%s is informational with a rationale',
    (_id, entry) => {
      // Detecting a framework is not a vulnerability. A higher severity needs
      // its own evidence, and none exists yet.
      expect(entry.severity.level).toBe('informational')
      expect(entry.severity.rationale.length).toBeGreaterThan(20)
    },
  )
})

describe('rules', () => {
  it('registers one rule per signature in an optional analyzer', () => {
    const analyzer = createFrameworkFingerprintAnalyzer()
    const ids = analyzer.rules.map((rule) => rule.id)

    expect(analyzer.id).toBe('framework-fingerprint')
    expect(analyzer.required).toBe(false)
    expect(createFrameworkFingerprintAnalyzer({ required: true }).required).toBe(true)
    expect(new Set(ids).size).toBe(FINGERPRINT_CATALOG.length)
    expect(ids).toEqual(FINGERPRINT_CATALOG.map((entry) => entry.ruleId))
    expect(analyzer.rules.map((rule) => [rule.title, rule.defaultSeverity])).toEqual(
      FINGERPRINT_CATALOG.map((entry) => [entry.title, entry.severity]),
    )
  })

  it.each(FIXTURES.map((fixture) => [fixture] as const))(
    'adds a do-not-remove remediation only to runtime-required findings in %s',
    async (fixture) => {
      for (const finding of await findingsOf(fixture)) {
        const entry = EVIDENCE.find((candidate) => `fingerprint/${candidate.id}` === finding.ruleId)
        expect(entry, finding.ruleId).toBeDefined()
        if (entry?.classification.category === 'runtime-required') {
          expect(finding.remediation?.safety).toBe('unsafe')
        } else {
          expect(finding.remediation).toBeUndefined()
        }
        expect(finding.severity).toBe('informational')
      }
    },
  )
})

describe('framework summary', () => {
  it.each<[FixtureName, string[]]>([
    ['vue-standalone', ['vue']],
    ['vite-spa', ['vue']],
    ['nuxt-ssr', ['nuxt', 'vue']],
    ['nuxt-generate', ['nuxt', 'vue']],
  ])('detects the frameworks of %s without guessing a version', async (fixture, frameworks) => {
    const summary = summarizeFrameworks(await findingsOf(fixture))

    expect(summary.map((item) => item.framework)).toEqual(frameworks)
    for (const item of summary) {
      expect(item.version.status).toBe('not-identified')
      expect(item.signatures.length).toBeGreaterThan(0)
    }
  })

  function finding(id: string): Finding {
    return {
      ruleId: `fingerprint/${id}`,
      pillar: 'fingerprint',
      severity: 'informational',
      confidence: 'high',
      message: 'x',
    }
  }

  it('uses the highest confidence among matched signatures, without adding them up', () => {
    const summary = summarizeFrameworks([
      finding('vue-global-flag'),
      finding('vue-reactive-flag'),
      finding('vue-global-flag'),
    ])

    expect(summary).toEqual([
      {
        framework: 'vue',
        confidence: 'medium',
        signatures: ['vue-global-flag', 'vue-reactive-flag'],
        version: {
          status: 'not-identified',
          reason: 'No catalogued signature identifies a framework version.',
        },
      },
    ])
  })

  it('ignores findings of other rules and reports nothing without matches', () => {
    expect(summarizeFrameworks([])).toEqual([])
    expect(summarizeFrameworks([finding('unknown')])).toEqual([])
  })
})
