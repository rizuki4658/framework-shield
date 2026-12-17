import {
  createAnalyzerRegistry,
  createFingerprintAnalyzer,
  MAX_FINGERPRINT_SNIPPETS,
  resolveConfig,
  runAudit,
  shouldFailBuild,
} from '@framework-shield/core'
import type {
  Analyzer,
  ArtifactKind,
  BuildContext,
  CreateFingerprintAnalyzerOptions,
  Evidence,
  Finding,
  FingerprintRule,
  FingerprintSignature,
  Remediation,
} from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'

interface MemoryFile {
  readonly path: string
  readonly kind: ArtifactKind
  readonly text: string
}

/** In-memory build context. Artifacts are sorted by path, like `createBuildContext`. */
function memoryBuild(files: readonly MemoryFile[]): BuildContext {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1))
  const byPath = new Map(sorted.map((file) => [file.path, file]))
  const artifacts = sorted.map(({ path, kind, text }) => ({ path, kind, size: text.length }))
  return {
    metadata: { rootDir: '/build', artifactCount: artifacts.length, totalSize: 0 },
    artifacts,
    diagnostics: [],
    getArtifact: (path) => artifacts.find((artifact) => artifact.path === path),
    readText: (path) => {
      const file = byPath.get(path)
      return file === undefined
        ? Promise.reject(new Error(`Unknown artifact "${path}"`))
        : Promise.resolve(file.text)
    },
    readBytes: () => Promise.reject(new Error('not used')),
  }
}

function script(path: string, text: string): MemoryFile {
  return { path, kind: 'script', text }
}

const RULE: FingerprintRule = {
  id: 'fingerprint/test-runtime',
  pillar: 'fingerprint',
  title: 'Test runtime signature',
  description: 'The test runtime is identifiable in the bundle.',
  defaultSeverity: 'low',
}

const SIGNATURE = {
  id: 'test-global',
  ruleId: 'fingerprint/test-runtime',
  description: 'The test runtime global is present.',
  artifactKinds: ['script'],
  pattern: '__TEST__',
  confidence: 'high',
  runtimeRequired: false,
} satisfies FingerprintSignature

function analyzer(overrides: Partial<CreateFingerprintAnalyzerOptions> = {}): Analyzer {
  return createFingerprintAnalyzer({
    id: 'test-fingerprint',
    required: true,
    rules: [RULE],
    signatures: [SIGNATURE],
    ...overrides,
  })
}

async function analyze(files: readonly MemoryFile[], target = analyzer()): Promise<Finding[]> {
  const { findings } = await target.analyze({ build: memoryBuild(files), config: resolveConfig() })
  return [...findings]
}

async function analyzeOne(files: readonly MemoryFile[], target = analyzer()): Promise<Finding> {
  const findings = await analyze(files, target)
  expect(findings).toHaveLength(1)
  return findings[0] as Finding
}

function measurement(finding: Finding, metric: string): number | undefined {
  const evidence = finding.evidence?.find(
    (item): item is Extract<Evidence, { kind: 'measurement' }> =>
      item.kind === 'measurement' && item.metric === metric,
  )
  return evidence?.value
}

function snippets(finding: Finding): Extract<Evidence, { kind: 'snippet' }>[] {
  return (finding.evidence ?? []).filter(
    (item): item is Extract<Evidence, { kind: 'snippet' }> => item.kind === 'snippet',
  )
}

describe('createFingerprintAnalyzer', () => {
  describe('literal matching', () => {
    it('matches the pattern literally and case-sensitively', async () => {
      const target = analyzer({ signatures: [{ ...SIGNATURE, pattern: 'a.b*' }] })

      expect(await analyze([script('a.js', 'axbb A.B* a.b')], target)).toEqual([])
      const finding = await analyzeOne([script('a.js', 'x a.b* y')], target)
      expect(measurement(finding, 'occurrences')).toBe(1)
    })

    it('counts occurrences without overlap', async () => {
      const target = analyzer({ signatures: [{ ...SIGNATURE, pattern: 'aa' }] })
      const finding = await analyzeOne([script('a.js', 'aaaaa')], target)

      expect(measurement(finding, 'occurrences')).toBe(2)
    })

    it('reports nothing when no artifact matches', async () => {
      expect(await analyze([script('a.js', 'console.log(1)')])).toEqual([])
    })

    it('reads only artifacts of the kinds a signature searches, once each', async () => {
      const target = analyzer({
        rules: [RULE],
        signatures: [SIGNATURE, { ...SIGNATURE, id: 'test-attribute', pattern: 'data-test' }],
      })
      const build = memoryBuild([
        script('app.js', '__TEST__ data-test'),
        { path: 'app.css', kind: 'style', text: '__TEST__' },
        { path: 'logo.png', kind: 'asset', text: '__TEST__' },
      ])
      const readText = vi.spyOn(build, 'readText')

      const { findings } = await target.analyze({ build, config: resolveConfig() })

      expect(readText).toHaveBeenCalledTimes(1)
      expect(readText).toHaveBeenCalledWith('app.js')
      expect(findings.map((finding) => measurement(finding, 'files'))).toEqual([1, 1])
    })
  })

  describe('aggregation', () => {
    it('reports one finding per signature for the whole build', async () => {
      const finding = await analyzeOne([
        script('a.js', '__TEST__ __TEST__ __TEST__'),
        script('b.js', '__TEST__'),
        script('c.js', 'nothing here'),
      ])

      expect(measurement(finding, 'files')).toBe(2)
      expect(measurement(finding, 'occurrences')).toBe(4)
    })

    it('builds the finding from the rule and the signature', async () => {
      const finding = await analyzeOne([script('a.js', '__TEST__'), script('b.js', '__TEST__')])

      expect(finding).toMatchObject({
        ruleId: 'fingerprint/test-runtime',
        pillar: 'fingerprint',
        severity: 'low',
        confidence: 'high',
        message:
          'Signature "test-global": The test runtime global is present. ' +
          'Found 2 occurrences in 2 files.',
      })
      expect(finding.evidence?.slice(0, 2)).toEqual([
        { kind: 'measurement', metric: 'files', value: 2, unit: 'count' },
        { kind: 'measurement', metric: 'occurrences', value: 2, unit: 'count' },
      ])
    })

    it('uses singular nouns for a single occurrence', async () => {
      const finding = await analyzeOne([script('a.js', '__TEST__')])

      expect(finding.message).toMatch(/Found 1 occurrence in 1 file\.$/)
    })

    it('keeps signatures that share a rule apart, in declaration order', async () => {
      const target = analyzer({
        signatures: [
          { ...SIGNATURE, id: 'second', pattern: 'BBB' },
          { ...SIGNATURE, id: 'first', pattern: 'AAA' },
        ],
      })
      const findings = await analyze([script('a.js', 'AAA BBB BBB')], target)

      expect(findings.map((finding) => finding.message.split(':')[0])).toEqual([
        'Signature "second"',
        'Signature "first"',
      ])
      expect(findings.map((finding) => measurement(finding, 'occurrences'))).toEqual([2, 1])
    })
  })

  describe('evidence', () => {
    it(`keeps at most ${String(MAX_FINGERPRINT_SNIPPETS)} snippets while counting every occurrence`, async () => {
      const files = Array.from({ length: 8 }, (_, index) =>
        script(`chunk-${String(index)}.js`, '__TEST__ __TEST__'),
      )
      const finding = await analyzeOne(files)

      expect(MAX_FINGERPRINT_SNIPPETS).toBe(5)
      expect(snippets(finding)).toHaveLength(5)
      expect(measurement(finding, 'files')).toBe(8)
      expect(measurement(finding, 'occurrences')).toBe(16)
    })

    it('counts every occurrence in a file, not only those kept as snippets', async () => {
      const finding = await analyzeOne([script('a.js', '__TEST__;'.repeat(12))])

      expect(snippets(finding)).toHaveLength(5)
      expect(measurement(finding, 'files')).toBe(1)
      expect(measurement(finding, 'occurrences')).toBe(12)
    })

    it('orders snippets by occurrence rank, then path, so distinct files come first', async () => {
      const finding = await analyzeOne([
        script('b.js', '__TEST__\n__TEST__\n__TEST__'),
        script('a.js', '__TEST__\n__TEST__\n__TEST__'),
      ])

      expect(snippets(finding).map((snippet) => snippet.location)).toEqual([
        { file: 'a.js', line: 1, column: 1 },
        { file: 'b.js', line: 1, column: 1 },
        { file: 'a.js', line: 2, column: 1 },
        { file: 'b.js', line: 2, column: 1 },
        { file: 'a.js', line: 3, column: 1 },
      ])
    })

    it('produces identical evidence across runs', async () => {
      const files = [
        script('z.js', 'x __TEST__ __TEST__'),
        script('m.js', '__TEST__'),
        script('a.js', 'y\n  __TEST__'),
      ]

      expect(await analyze(files)).toEqual(await analyze([...files].reverse()))
    })

    it('locates matches by line and column, including after CRLF line breaks', async () => {
      const finding = await analyzeOne([script('a.js', 'one\r\ntwo\r\n  __TEST__')])

      expect(snippets(finding)[0]?.location).toEqual({ file: 'a.js', line: 3, column: 3 })
    })

    it('limits snippets to the match and its surrounding context', async () => {
      const before = 'b'.repeat(1000)
      const after = 'a'.repeat(1000)
      const finding = await analyzeOne([script('a.js', `${before}__TEST__${after}`)])

      expect(snippets(finding)[0]?.text).toBe(`${'b'.repeat(40)}__TEST__${'a'.repeat(40)}`)
    })

    it('includes the start or end of the file when the match is near it', async () => {
      const finding = await analyzeOne([script('a.js', 'x=__TEST__;')])

      expect(snippets(finding)[0]?.text).toBe('x=__TEST__;')
    })

    it('redacts snippets before they reach the finding', async () => {
      const finding = await analyzeOne([script('a.js', '\u001b[31m__TEST__\u0007')])

      expect(snippets(finding)[0]?.text).toBe('�[31m__TEST__�')
    })

    it('never splits a surrogate pair at the edge of a snippet', async () => {
      const finding = await analyzeOne([script('a.js', `😀${'x'.repeat(39)}__TEST__`)])

      expect(snippets(finding)[0]?.text).toBe(`😀${'x'.repeat(39)}__TEST__`)
    })
  })

  describe('remediation', () => {
    it('marks runtime-required signatures as unsafe to remove', async () => {
      const target = analyzer({ signatures: [{ ...SIGNATURE, runtimeRequired: true }] })
      const finding = await analyzeOne([script('a.js', '__TEST__')], target)

      expect(finding.remediation).toMatchObject({ safety: 'unsafe' })
      expect(finding.remediation?.summary).toContain('Do not remove it')
    })

    it('passes the remediation of other signatures through', async () => {
      const remediation = { summary: 'Disable the test global.', safety: 'review' } as const
      const target = analyzer({ signatures: [{ ...SIGNATURE, remediation }] })

      expect((await analyzeOne([script('a.js', '__TEST__')], target)).remediation).toEqual(
        remediation,
      )
      expect((await analyzeOne([script('a.js', '__TEST__')])).remediation).toBeUndefined()
    })
  })

  describe('validation', () => {
    it('returns an immutable analyzer independent of the input arrays', () => {
      const signatures = [SIGNATURE]
      const target = analyzer({ signatures })
      signatures.push({ ...SIGNATURE, id: 'later' })

      expect(Object.isFrozen(target)).toBe(true)
      expect(Object.isFrozen(target.rules)).toBe(true)
      expect(target.rules).toEqual([RULE])
    })

    it.each<[string, Partial<CreateFingerprintAnalyzerOptions>, string]>([
      ['no signatures', { signatures: [] }, 'no signatures'],
      [
        'duplicate signature ids',
        { signatures: [SIGNATURE, SIGNATURE] },
        'duplicate signature id "test-global"',
      ],
      [
        'signature ids that are not kebab-case',
        { signatures: [{ ...SIGNATURE, id: 'TestGlobal' }] },
        'signature "TestGlobal": id must be kebab-case',
      ],
      [
        'undeclared rules',
        { signatures: [{ ...SIGNATURE, ruleId: 'fingerprint/other' }] },
        'signature "test-global": rule "fingerprint/other" is not declared',
      ],
      [
        'unused rules',
        { rules: [RULE, { ...RULE, id: 'fingerprint/unused' }] },
        'rule "fingerprint/unused" is not used by any signature',
      ],
      ['duplicate rules', { rules: [RULE, RULE] }, 'duplicate rule id "fingerprint/test-runtime"'],
      [
        'empty patterns',
        { signatures: [{ ...SIGNATURE, pattern: '' }] },
        'signature "test-global": pattern must be a non-empty string',
      ],
      [
        'empty artifact kinds',
        { signatures: [{ ...SIGNATURE, artifactKinds: [] }] },
        'signature "test-global": artifactKinds must be a non-empty list of artifact kinds',
      ],
    ])('rejects %s', (_case, overrides, problem) => {
      expect(() => analyzer(overrides)).toThrow(problem)
    })

    // Plain JavaScript catalogs bypass the types, so these are checked at runtime too.
    it.each<[string, unknown, string]>([
      [
        'regular expression patterns',
        { ...SIGNATURE, pattern: /__TEST__/ },
        'pattern must be a non-empty string',
      ],
      [
        'unknown artifact kinds',
        { ...SIGNATURE, artifactKinds: ['javascript'] },
        'artifactKinds must be a non-empty list of artifact kinds',
      ],
      ['invalid confidence', { ...SIGNATURE, confidence: 'certain' }, 'confidence "certain"'],
      [
        'remediations on runtime-required signatures',
        { ...SIGNATURE, runtimeRequired: true, remediation: { summary: 'x', safety: 'safe' } },
        'a runtime-required signature cannot have a remediation',
      ],
    ])('rejects %s at runtime', (_case, signature, problem) => {
      expect(() => analyzer({ signatures: [signature as FingerprintSignature] })).toThrow(problem)
    })

    it('rejects rules of other pillars at runtime', () => {
      const rule = { ...RULE, id: 'hardening/test', pillar: 'hardening' } as unknown
      expect(() => analyzer({ rules: [RULE, rule as FingerprintRule] })).toThrow(
        'rule "hardening/test" is not a fingerprint rule',
      )
    })

    it('reports every problem at once', () => {
      expect(() =>
        analyzer({ id: 'bad', signatures: [{ ...SIGNATURE, id: 'Bad', pattern: '' }] }),
      ).toThrow(
        [
          'Invalid fingerprint analyzer "bad":',
          '  - signature "Bad": id must be kebab-case',
          '  - signature "Bad": pattern must be a non-empty string',
        ].join('\n'),
      )
    })
  })

  describe('in an audit', () => {
    function brokenBuild(): BuildContext {
      return {
        ...memoryBuild([script('a.js', '')]),
        readText: () => Promise.reject(new Error('EIO')),
      }
    }

    async function audit(target: Analyzer, build: BuildContext) {
      return runAudit({
        registry: createAnalyzerRegistry([target]),
        build,
        config: resolveConfig(),
      })
    }

    it('makes the audit incomplete and fails the build when a required analyzer fails', async () => {
      const result = await audit(analyzer({ required: true }), brokenBuild())

      expect(result.status).toBe('incomplete')
      expect(shouldFailBuild(result)).toBe(true)
      expect(result.analyzers[0]).toMatchObject({ status: 'failed', required: true })
      expect(result.analyzers[0]?.diagnostics).toEqual([
        {
          level: 'error',
          code: 'analyzer-failed',
          message: 'Analyzer "test-fingerprint" failed: EIO',
        },
      ])
    })

    it('reports a failed optional analyzer without failing the build', async () => {
      const result = await audit(analyzer({ required: false }), brokenBuild())

      expect(result.status).toBe('passed')
      expect(shouldFailBuild(result)).toBe(false)
      expect(result.analyzers[0]).toMatchObject({ status: 'failed', required: false })
      expect(result.analyzers[0]?.diagnostics).toEqual([
        {
          level: 'warning',
          code: 'analyzer-failed',
          message: 'Analyzer "test-fingerprint" failed: EIO',
        },
      ])
    })

    it('produces findings that satisfy the audit contract', async () => {
      const result = await audit(analyzer(), memoryBuild([script('a.js', '__TEST__')]))

      expect(result.status).toBe('passed')
      expect(result.analyzers[0]?.status).toBe('completed')
      expect(result.findings).toHaveLength(1)
      expect(result.findings[0]).toMatchObject({ analyzerId: 'test-fingerprint', severity: 'low' })
    })
  })
})

describe('FingerprintSignature types', () => {
  it('rejects invalid signatures at compile time', () => {
    const remediation: Remediation = { summary: 'Remove it.', safety: 'safe' }
    // @ts-expect-error runtime-required signatures cannot carry a remediation
    const withRemediation: FingerprintSignature = {
      ...SIGNATURE,
      runtimeRequired: true,
      remediation,
    }
    // @ts-expect-error signatures report fingerprint rules only
    const hardeningRule: FingerprintSignature = { ...SIGNATURE, ruleId: 'hardening/x' }
    // @ts-expect-error patterns are literal strings
    const regExpPattern: FingerprintSignature = { ...SIGNATURE, pattern: /x/ }
    // @ts-expect-error fingerprint rules are never critical
    const criticalRule: FingerprintRule = { ...RULE, defaultSeverity: 'critical' }
    // @ts-expect-error only fingerprint rules can be registered
    const hardening: FingerprintRule = { ...RULE, id: 'hardening/x', pillar: 'hardening' }

    expect([withRemediation, hardeningRule, regExpPattern, criticalRule, hardening]).toHaveLength(5)
  })
})
