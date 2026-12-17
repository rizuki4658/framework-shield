import {
  createAnalyzerRegistry,
  createDevelopmentArtifactAnalyzer,
  createReport,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { BuildContext, Finding } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

const HMR = 'g.__VUE_HMR_RUNTIME__={}'
const WARN = 'console.warn(`[Vue warn]: ${m}`)'
const NOTICE = 'console.info("You are running a development build of Vue.")'
const HOOK = 'h(t.__VUE_DEVTOOLS_GLOBAL_HOOK__,t)'
const PARENT = 'd(e,"__vueParentComponent",p,!0)'

async function findings(files: readonly MemoryFile[]): Promise<readonly Finding[]> {
  return (
    await createDevelopmentArtifactAnalyzer().analyze({
      build: memoryBuild(files),
      config: resolveConfig(),
    })
  ).findings
}

function shape(finding: Finding | undefined): string {
  if (finding === undefined) {
    return 'none'
  }
  const values = (finding.evidence ?? []).map((e) =>
    e.kind === 'measurement' ? `${e.metric}=${String(e.value)}` : '',
  )
  return `${finding.ruleId} ${finding.confidence} ${values.join(' ')}`
}

describe('createDevelopmentArtifactAnalyzer', () => {
  it('declares two medium hardening rules and is required by default', () => {
    const analyzer = createDevelopmentArtifactAnalyzer()

    expect(analyzer.id).toBe('development-artifacts')
    expect(analyzer.required).toBe(true)
    expect(createDevelopmentArtifactAnalyzer({ required: false }).required).toBe(false)
    expect(analyzer.rules.map((rule) => [rule.id, rule.pillar, rule.defaultSeverity])).toEqual([
      ['hardening/vue-development-build', 'hardening', 'medium'],
      ['hardening/vue-prod-devtools', 'hardening', 'medium'],
    ])
  })

  describe('development build', () => {
    it.each([
      [
        'the HMR runtime alone: high',
        HMR,
        'hardening/vue-development-build high hmr-runtime-references=1 vue-warn-references=0 development-build-notices=0',
      ],
      [
        'the HMR runtime and warnings: high',
        `${HMR};${WARN};${WARN}`,
        'hardening/vue-development-build high hmr-runtime-references=1 vue-warn-references=2 development-build-notices=0',
      ],
      [
        'the warning prefix alone: medium',
        WARN,
        'hardening/vue-development-build medium hmr-runtime-references=0 vue-warn-references=1 development-build-notices=0',
      ],
      [
        'the notice as supplementary evidence',
        `${HMR};${NOTICE}`,
        'hardening/vue-development-build high hmr-runtime-references=1 vue-warn-references=0 development-build-notices=1',
      ],
    ])('detects %s', async (_case, code, expected) => {
      const result = await findings([script('a.js', code)])

      expect(result.map(shape)).toEqual([expected])
      expect(result[0]?.severity).toBe('medium')
    })

    it('does not trigger on the development build notice alone', async () => {
      expect(await findings([script('a.js', NOTICE)])).toEqual([])
    })

    it('explains that a warning prefix alone may be an ordinary string', async () => {
      const [finding] = await findings([script('a.js', WARN)])

      expect(finding?.message).toBe(
        '"a.js" contains the Vue development build (development warnings). Only the warning ' +
          'prefix was found, which can also occur as an ordinary string.',
      )
    })
  })

  describe('devtools hook', () => {
    it('reports the hook in a production build, corroborated by the element property', async () => {
      const [finding] = await findings([script('a.js', `${HOOK};${PARENT}`)])

      expect(shape(finding)).toBe(
        'hardening/vue-prod-devtools high devtools-hook-references=1 parent-component-references=1',
      )
      expect(finding?.message).toBe(
        '"a.js" contains the Vue devtools integration hook in a production build. This shows ' +
          'production devtools support is built in, not that anyone uses Vue Devtools.',
      )
    })

    it('has medium confidence for the hook alone, which a library may also contain', async () => {
      expect((await findings([script('a.js', HOOK)])).map(shape)).toEqual([
        'hardening/vue-prod-devtools medium devtools-hook-references=1 parent-component-references=0',
      ])
    })

    it.each([
      ['the HMR runtime', HMR],
      ['the warning prefix', WARN],
    ])('is not reported for a development build (%s)', async (_case, marker) => {
      const result = await findings([script('a.js', `${marker};${HOOK};${PARENT}`)])

      expect(result.map((f) => f.ruleId)).toEqual(['hardening/vue-development-build'])
    })

    it('judges every artifact on its own', async () => {
      const result = await findings([script('a.js', HMR), script('b.js', HOOK)])

      expect(result.map((f) => `${f.ruleId} ${f.location?.file ?? ''}`)).toEqual([
        'hardening/vue-development-build a.js',
        'hardening/vue-prod-devtools b.js',
      ])
    })
  })

  it('only searches scripts', async () => {
    expect(
      await findings([
        { path: 'a.css', kind: 'style', content: HMR },
        { path: 'a.html', kind: 'html', content: HOOK },
      ]),
    ).toEqual([])
  })
})

describe('development artifact analyzer in an audit', () => {
  async function audit(build: BuildContext, failOn: 'critical' | 'medium') {
    const result = await runAudit({
      registry: createAnalyzerRegistry([createDevelopmentArtifactAnalyzer()]),
      build,
      config: resolveConfig({ failOn }),
    })
    return { result, report: createReport({ build, audit: result }) }
  }

  it('follows failOn like every other finding', async () => {
    const build = memoryBuild([script('a.js', HMR)])

    expect((await audit(build, 'critical')).report.outcome.failBuild).toBe(false)
    expect((await audit(build, 'medium')).report.outcome.failBuild).toBe(true)
  })

  it('makes the audit incomplete when it fails, because it is required', async () => {
    const build = {
      ...memoryBuild([script('a.js', HMR)]),
      readText: () => Promise.reject(new Error('EIO')),
    }
    const { result, report } = await audit(build, 'critical')

    expect(result.status).toBe('incomplete')
    expect(report.outcome.reasons.map((reason) => reason.code)).toEqual(['audit-incomplete'])
  })
})
