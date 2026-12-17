import {
  createAnalyzerRegistry,
  createMetadataAnalyzer,
  createReport,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { Finding } from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

const LICENSE = 'hardening/metadata-license-comment'
const COMMENT = 'hardening/metadata-comment'

async function findings(files: readonly MemoryFile[]): Promise<readonly Finding[]> {
  return (
    await createMetadataAnalyzer().analyze({ build: memoryBuild(files), config: resolveConfig() })
  ).findings
}

function shape(list: readonly Finding[]): string[] {
  return list.map((f) => {
    const values = (f.evidence ?? []).map((e) =>
      e.kind === 'measurement' ? `${e.metric}=${String(e.value)}` : '',
    )
    return `${f.ruleId} ${f.location?.file ?? ''} ${String(f.location?.line)}:${String(f.location?.column)} ${values.join(' ')}`
  })
}

const style = (path: string, content: string): MemoryFile => ({ path, kind: 'style', content })
const html = (path: string, content: string): MemoryFile => ({ path, kind: 'html', content })

describe('createMetadataAnalyzer', () => {
  it('declares two informational hardening rules and is optional by default', () => {
    const analyzer = createMetadataAnalyzer()

    expect(analyzer.id).toBe('metadata')
    expect(analyzer.required).toBe(false)
    expect(createMetadataAnalyzer({ required: true }).required).toBe(true)
    expect(analyzer.rules.map((rule) => [rule.id, rule.pillar, rule.defaultSeverity])).toEqual([
      [LICENSE, 'hardening', 'informational'],
      [COMMENT, 'hardening', 'informational'],
    ])
  })

  describe('license comments', () => {
    it.each([
      ['/*!', '/*! lib */'],
      ['@license', '/** @license MIT */'],
      ['@preserve', '/* @preserve */'],
      ['(c)', '/* (C) 2024 Someone */'],
      ['©', '/* © Someone */'],
      ['copyright', '// COPYRIGHT Someone'],
    ])('recognizes %s', async (_case, comment) => {
      expect(shape(await findings([script('a.js', `${comment}\nx()`)]))).toEqual([
        `${LICENSE} a.js 1:1 license-comments=1 version-identifiers=0`,
      ])
    })

    it('counts version identifiers and tells users to keep the comments', async () => {
      const [finding] = await findings([
        script('a.js', '/*! a v1.2.3 */\n/** b 2.0.0-beta.1 @license MIT */\nx()'),
      ])

      expect(shape(finding === undefined ? [] : [finding])).toEqual([
        `${LICENSE} a.js 1:1 license-comments=2 version-identifiers=2`,
      ])
      expect(finding?.message).toBe(
        '"a.js" starts with 2 license or copyright comments. Keep them: the license of the code ' +
          'may require them. They contain 2 version identifiers.',
      )
      expect(finding?.remediation).toBeUndefined()
    })

    it('works for styles', async () => {
      expect(shape(await findings([style('a.css', '/*! normalize v8.0.1 */a{}')]))).toEqual([
        `${LICENSE} a.css 1:1 license-comments=1 version-identifiers=1`,
      ])
    })
  })

  describe('other leading comments', () => {
    it('reports comments that are not license comments, apart from license comments', async () => {
      expect(
        shape(
          await findings([script('a.js', '/*! lib */\n/* global Vue */\n// eslint-disable\nx()')]),
        ),
      ).toEqual([
        `${LICENSE} a.js 1:1 license-comments=1 version-identifiers=0`,
        `${COMMENT} a.js 2:1 comments=2`,
      ])
    })

    it('skips a byte order mark and a hashbang', async () => {
      expect(
        shape(await findings([script('a.js', '﻿#!/usr/bin/env node\n/* note */\nx()')])),
      ).toEqual([`${COMMENT} a.js 2:1 comments=1`])
    })

    it('never reports the content of a comment', async () => {
      const result = await findings([script('a.js', '/* token sk_live_1234567890 */\nx()')])

      expect(JSON.stringify(result)).not.toContain('sk_live')
    })
  })

  describe('conservative detection', () => {
    it.each([
      ['a comment after code', 'x();/* later */'],
      ['comment-like text in a string', 'var a="/* not a comment */",b=1'],
      ['a line comment marker in a string', 'var a="//x";/*x*/'],
      ['comment-like text in a regular expression', 'var r=/\\/\\*x/;/* late */'],
      ['an unterminated comment', '/* no end'],
      ['minified code with a comment inside', '!function(){/*x*/return 1}()'],
    ])('ignores %s', async (_case, code) => {
      expect(await findings([script('a.js', code)])).toEqual([])
    })

    it('does not treat // as a comment in styles', async () => {
      expect(await findings([style('a.css', '//x\na{}')])).toEqual([])
    })
  })

  describe('functional comments', () => {
    it.each([
      ['the Nuxt compile hint', '//# allFunctionsCalledOnLoad\nx()'],
      ['a source map reference', '//# sourceMappingURL=a.js.map'],
      ['a legacy source map reference', '//@ sourceMappingURL=a.js.map'],
    ])('does not report %s', async (_case, code) => {
      expect(await findings([script('a.js', code)])).toEqual([])
    })

    it('does not report a CSS source map reference', async () => {
      expect(await findings([style('a.css', '/*# sourceMappingURL=a.css.map */a{}')])).toEqual([])
    })

    it('does not report Vue server-side rendering markers', async () => {
      const markers = [
        '<!--[-->',
        '<!--]-->',
        '<!---->',
        '<!--teleport start-->',
        '<!--teleport end-->',
        '<!--teleport start anchor-->',
        '<!--teleport anchor-->',
      ]
      expect(await findings([html('a.html', `<div>${markers.join('')}</div>`)])).toEqual([])
    })

    it('reads no build metadata file', async () => {
      const build = memoryBuild([
        { path: '_nuxt/builds/latest.json', kind: 'other', content: '{"id":"x","timestamp":1}' },
        { path: '_nuxt/builds/meta/x.json', kind: 'other', content: '{}' },
      ])
      const readText = vi.spyOn(build, 'readText')
      const result = await createMetadataAnalyzer().analyze({ build, config: resolveConfig() })

      expect(result.findings).toEqual([])
      expect(readText).not.toHaveBeenCalled()
    })
  })

  describe('HTML comments', () => {
    it('reports other comments with the location of the first', async () => {
      expect(
        shape(
          await findings([
            html('a.html', '<html>\n  <!-- build 42 -->\n<!--[--><p><!-- x --></p>'),
          ]),
        ),
      ).toEqual([`${COMMENT} a.html 2:3 comments=2`])
    })

    it.each(['script', 'style', 'textarea', 'SCRIPT'])(
      'ignores comment-like text inside <%s>',
      async (tag) => {
        expect(
          await findings([html('a.html', `<${tag} type="x">a<!-- not a comment -->b</${tag}>`)]),
        ).toEqual([])
      },
    )
  })
})

describe('metadata analyzer in an audit', () => {
  async function audit(required: boolean) {
    const base = memoryBuild([script('a.js', '/* x */\nx()')])
    const build = { ...base, readText: () => Promise.reject(new Error('EIO')) }
    const result = await runAudit({
      registry: createAnalyzerRegistry([createMetadataAnalyzer({ required })]),
      build,
      config: resolveConfig({ failOn: 'informational' }),
    })
    return { result, report: createReport({ build, audit: result }) }
  }

  it('does not block the build when it fails, because it is optional by default', async () => {
    const { result, report } = await audit(false)

    expect(result.status).toBe('passed')
    expect(result.analyzers[0]).toMatchObject({ status: 'failed', required: false })
    expect(report.outcome.failBuild).toBe(false)
  })

  it('makes the audit incomplete when it fails and is configured as required', async () => {
    const { result } = await audit(true)

    expect(result.status).toBe('incomplete')
  })

  it('follows failOn: informational findings only fail on failOn: informational', async () => {
    const build = memoryBuild([script('a.js', '/* x */\nx()')])
    const run = async (failOn: 'critical' | 'informational') => {
      const result = await runAudit({
        registry: createAnalyzerRegistry([createMetadataAnalyzer()]),
        build,
        config: resolveConfig({ failOn }),
      })
      return createReport({ build, audit: result }).outcome.failBuild
    }

    expect(await run('critical')).toBe(false)
    expect(await run('informational')).toBe(true)
  })
})
