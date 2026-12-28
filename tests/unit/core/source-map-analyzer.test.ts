import {
  createAnalyzerRegistry,
  createReport,
  createSourceMapAnalyzer,
  formatJsonReport,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { BuildContext, Finding, SourceMapPolicy } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

function map(content: Record<string, unknown> = {}): string {
  return JSON.stringify({ version: 3, sources: ['src/a.js'], mappings: 'AAAA', ...content })
}

function sourceMap(path: string, content?: Record<string, unknown>): MemoryFile {
  return { path, kind: 'sourcemap', content: map(content) }
}

function style(path: string, content: string): MemoryFile {
  return { path, kind: 'style', content }
}

async function analyze(files: readonly MemoryFile[], sourceMaps: SourceMapPolicy = 'hidden') {
  return createSourceMapAnalyzer().analyze({
    build: memoryBuild(files),
    config: resolveConfig({ sourceMaps }),
  })
}

async function findings(files: readonly MemoryFile[], sourceMaps: SourceMapPolicy = 'hidden') {
  return (await analyze(files, sourceMaps)).findings
}

function summary(list: readonly Finding[]): string[] {
  return list.map((finding) => `${finding.ruleId} ${finding.location?.file ?? ''}`)
}

const referenced = [
  script('assets/a.js', 'console.log(1)\n//# sourceMappingURL=a.js.map'),
  sourceMap('assets/a.js.map'),
]
const unreferenced = [script('assets/a.js', 'console.log(1)'), sourceMap('assets/a.js.map')]

function inlineScript(path: string, content: Record<string, unknown>, encoding: 'base64' | 'uri') {
  const json = map(content)
  const data =
    encoding === 'base64'
      ? `data:application/json;charset=utf-8;base64,${Buffer.from(json).toString('base64')}`
      : `data:application/json,${encodeURIComponent(json)}`
  return script(path, `console.log(1)\n//# sourceMappingURL=${data}`)
}

describe('createSourceMapAnalyzer', () => {
  it('declares four hardening rules with their default severities', () => {
    const analyzer = createSourceMapAnalyzer()

    expect(analyzer.id).toBe('source-maps')
    expect(analyzer.rules.map((rule) => [rule.id, rule.pillar, rule.defaultSeverity])).toEqual([
      ['hardening/source-map-policy', 'hardening', 'medium'],
      ['hardening/source-map-present', 'hardening', 'informational'],
      ['hardening/source-map-embedded-source', 'hardening', 'informational'],
      ['hardening/source-map-local-path', 'hardening', 'medium'],
    ])
  })

  it('is required by default', () => {
    expect(createSourceMapAnalyzer().required).toBe(true)
    expect(createSourceMapAnalyzer({ required: false }).required).toBe(false)
  })

  it.each<SourceMapPolicy>(['hidden', 'forbid', 'allow'])(
    'reports nothing without source maps under %s',
    async (policy) => {
      expect(await analyze([script('a.js', 'console.log(1)')], policy)).toEqual({
        findings: [],
        diagnostics: [],
      })
    },
  )

  describe("sourceMaps: 'hidden'", () => {
    it('reports a public reference as a policy violation', async () => {
      const result = await findings(referenced)

      expect(summary(result)).toEqual(['hardening/source-map-policy assets/a.js'])
      expect(result[0]).toMatchObject({
        severity: 'medium',
        confidence: 'high',
        message:
          '"assets/a.js" references its source map "assets/a.js.map" through sourceMappingURL, ' +
          "which sourceMaps: 'hidden' does not allow.",
        evidence: [{ kind: 'artifact', path: 'assets/a.js.map' }],
      })
    })

    it('allows an unreferenced map and reports its presence', async () => {
      const result = await findings(unreferenced)

      expect(summary(result)).toEqual(['hardening/source-map-present assets/a.js.map'])
      expect(result[0]?.severity).toBe('informational')
    })

    it('reports an inline source map as a policy violation', async () => {
      const result = await findings([inlineScript('a.js', {}, 'base64')])

      expect(summary(result)).toEqual(['hardening/source-map-policy a.js'])
    })

    it.each([
      [
        'a missing map file, without quoting its path',
        'missing.js.map',
        'references a source map that is not in the build output through sourceMappingURL',
      ],
      [
        'a Windows drive path, without quoting it',
        'C:\\Users\\alice\\shop\\a.js.map',
        'references a source map that is not in the build output through sourceMappingURL',
      ],
      [
        'a Windows drive path with forward slashes, without quoting it',
        'C:/Users/alice/shop/a.js.map',
        'references a source map that is not in the build output through sourceMappingURL',
      ],
      [
        'a Windows network path, without quoting it',
        '\\\\alice-pc\\shop\\a.js.map',
        'references a source map that is not in the build output through sourceMappingURL',
      ],
      [
        'an external URL',
        'https://cdn.example.com/a.js.map',
        'references its source map an external URL',
      ],
      [
        'a protocol-relative URL',
        '//cdn.example.com/a.js.map',
        'references its source map an external URL',
      ],
    ])('reports a reference to %s', async (_case, url, text) => {
      const result = await findings([script('a.js', `x()\n//# sourceMappingURL=${url}`)])

      expect(summary(result)).toEqual(['hardening/source-map-policy a.js'])
      expect(result[0]?.message).toContain(text)
      expect(result[0]?.message).not.toContain('missing.js.map')
      expect(result[0]?.message).not.toContain('alice')
      expect(result[0]?.evidence).toEqual([{ kind: 'artifact', path: 'a.js' }])
    })

    it('resolves root-relative references and CSS comments', async () => {
      const result = await findings([
        style('assets/a.css', 'a{}\n/*# sourceMappingURL=/assets/a.css.map */'),
        sourceMap('assets/a.css.map'),
      ])

      expect(result[0]?.evidence).toEqual([{ kind: 'artifact', path: 'assets/a.css.map' }])
    })

    it('ignores sourceMappingURL text that is not a comment at the start of a line', async () => {
      const result = await findings([
        script('a.js', 'const s = "//# sourceMappingURL=a.js.map"; f("x //# sourceMappingURL=b")'),
        sourceMap('a.js.map'),
      ])

      expect(summary(result)).toEqual(['hardening/source-map-present a.js.map'])
    })
  })

  describe("sourceMaps: 'forbid'", () => {
    it('reports every map file and inline map, referenced or not', async () => {
      const result = await findings(
        [...referenced, sourceMap('b.js.map'), inlineScript('c.js', {}, 'uri')],
        'forbid',
      )

      expect(summary(result)).toEqual([
        'hardening/source-map-policy c.js',
        'hardening/source-map-policy assets/a.js.map',
        'hardening/source-map-policy b.js.map',
      ])
    })

    it('does not report a reference to a missing map: no map is left in the output', async () => {
      expect(
        await findings([script('a.js', 'x()\n//# sourceMappingURL=a.js.map')], 'forbid'),
      ).toEqual([])
    })
  })

  describe("sourceMaps: 'allow'", () => {
    it('reports presence only', async () => {
      const result = await findings([...referenced, inlineScript('c.js', {}, 'base64')], 'allow')

      expect(summary(result)).toEqual([
        'hardening/source-map-present c.js',
        'hardening/source-map-present assets/a.js.map',
      ])
    })
  })

  describe('embedded source', () => {
    it('counts non-empty sourcesContent entries of files and inline maps', async () => {
      const result = await findings(
        [
          sourceMap('a.js.map', { sourcesContent: ['const a = 1', null, ''] }),
          inlineScript('b.js', { sourcesContent: ['x', 'y'] }, 'base64'),
        ],
        'allow',
      )
      const embedded = result.filter((f) => f.ruleId === 'hardening/source-map-embedded-source')

      expect(embedded.map((f) => [f.location?.file, f.evidence, f.severity])).toEqual([
        [
          'b.js',
          [{ kind: 'measurement', metric: 'embedded-sources', value: 2, unit: 'count' }],
          'informational',
        ],
        [
          'a.js.map',
          [{ kind: 'measurement', metric: 'embedded-sources', value: 1, unit: 'count' }],
          'informational',
        ],
      ])
    })
  })

  describe('local paths', () => {
    async function localPaths(content: Record<string, unknown>): Promise<number | undefined> {
      const result = await findings([sourceMap('a.js.map', content)], 'allow')
      const finding = result.find((f) => f.ruleId === 'hardening/source-map-local-path')
      const evidence = finding?.evidence?.[0]
      return evidence?.kind === 'measurement' ? evidence.value : undefined
    }

    it.each([
      ['a macOS home path', { sources: ['/Users/alice/app/src/a.js'] }],
      ['a Linux home path', { sources: ['/home/ci/build/src/a.ts'] }],
      ['a root path', { sources: ['/root/project/a.js'] }],
      ['a CI workspace path', { sourceRoot: '/workspace/app/' }],
      ['a temporary directory', { file: '/tmp/build/a.js' }],
      ['a Windows path with backslashes', { sources: ['C:\\Users\\bob\\app\\a.js'] }],
      ['a Windows path with slashes', { sources: ['D:/work/app/src/a.js'] }],
      ['a file URL', { sources: ['file:///Users/alice/app/a.js'] }],
      [
        'an import inside embedded source',
        { sourcesContent: ['import x from "/home/ci/app/x.js"'] },
      ],
    ])('detects %s', async (_case, content) => {
      expect(await localPaths(content)).toBe(1)
    })

    it.each([
      ['a URL path on a host', 'https://example.com/home/a.js'],
      ['a protocol-relative URL', '//cdn.example.com/Users/a.js'],
      ['an asset URL', '/assets/index-a1b2.js'],
      ['a Nuxt asset URL', '/_nuxt/entry.js'],
      ['a relative package path', '../../node_modules/.pnpm/vue@3.5.47/node_modules/vue/index.js'],
      ['a package path', 'node_modules/@vue/shared/dist/shared.esm-bundler.js'],
      ['a virtual module', 'virtual:nuxt:%23build%2Fglobal-polyfills.mjs'],
      ['a null-prefixed virtual module', '\u0000plugin-vue:export-helper'],
      ['a webpack URL', 'webpack:///./src/a.js'],
      ['a Vite dev path', '/@fs/src/a.js'],
      ['an alias', '~/components/a.vue'],
      ['a URL with a port', 'http://localhost:3000/home/x.js'],
      ['a ratio', 'aspect 16:9'],
    ])('ignores %s', async (_case, source) => {
      expect(
        await localPaths({ sources: [source], sourcesContent: [`// ${source}`] }),
      ).toBeUndefined()
    })

    it('counts every path and never reports one', async () => {
      const result = await findings(
        [
          sourceMap('a.js.map', {
            sources: ['/Users/alice/app/a.js', 'C:\\Users\\alice\\b.js'],
            sourcesContent: ['import x from "/Users/alice/app/x.js"'],
          }),
        ],
        'allow',
      )
      const finding = result.find((f) => f.ruleId === 'hardening/source-map-local-path')

      expect(finding).toMatchObject({
        severity: 'medium',
        message:
          'Source map "a.js.map" contains 3 absolute file system paths of the build machine.',
        evidence: [{ kind: 'measurement', metric: 'local-paths', value: 3, unit: 'count' }],
      })
      expect(JSON.stringify(result)).not.toContain('alice')
    })
  })

  it('reports maps it cannot parse as a diagnostic, and still applies the policy', async () => {
    const result = await analyze(
      [
        { path: 'a.js.map', kind: 'sourcemap', content: 'not json' },
        script('b.js', 'x()\n//# sourceMappingURL=data:application/json;base64,%%%'),
      ],
      'forbid',
    )

    expect(summary(result.findings)).toEqual([
      'hardening/source-map-policy b.js',
      'hardening/source-map-policy a.js.map',
    ])
    expect(result.diagnostics?.map((d) => [d.code, d.file])).toEqual([
      ['invalid-source-map', 'b.js'],
      ['invalid-source-map', 'a.js.map'],
    ])
  })
})

describe('source map analyzer in an audit', () => {
  async function audit(build: BuildContext, failOn: 'critical' | 'medium') {
    const result = await runAudit({
      registry: createAnalyzerRegistry([createSourceMapAnalyzer()]),
      build,
      config: resolveConfig({ sourceMaps: 'hidden', failOn }),
    })
    return { result, report: createReport({ build, audit: result }) }
  }

  it('follows failOn like every other finding', async () => {
    const build = memoryBuild(referenced)

    expect((await audit(build, 'critical')).report.outcome.failBuild).toBe(false)
    expect((await audit(build, 'medium')).report.outcome).toMatchObject({
      failBuild: true,
      reasons: [{ code: 'audit-failed', failOn: 'medium', findings: 1 }],
    })
  })

  it('makes the audit incomplete when it fails, because it is required', async () => {
    const build = { ...memoryBuild(referenced), readText: () => Promise.reject(new Error('EIO')) }
    const { result, report } = await audit(build, 'critical')

    expect(result.status).toBe('incomplete')
    expect(report.outcome.reasons.map((reason) => reason.code)).toEqual(['audit-incomplete'])
  })

  it('never puts local paths into the report', async () => {
    const build = memoryBuild([sourceMap('a.js.map', { sources: ['/Users/alice/app/a.js'] })])
    const { report } = await audit(build, 'critical')

    expect(formatJsonReport(report)).not.toContain('alice')
  })
})
