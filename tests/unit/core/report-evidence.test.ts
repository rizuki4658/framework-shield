// Phase 9 STEP 3 review: evidence snippets through the real flow, from an
// analyzer through runAudit and createReport to the HTML report.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  createAnalyzerRegistry,
  createBuildContext,
  createFingerprintAnalyzer,
  createReport,
  formatHtmlReport,
  formatJsonReport,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import type { FingerprintRule, Report } from '@framework-shield/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// Internal: the sanitizer is not a public export.
import { createSanitizer } from '../../../packages/core/src/report/sanitize.js'
import { htmlProblems } from '../helpers/html.js'

const RULE: FingerprintRule = {
  id: 'fingerprint/test-runtime',
  pillar: 'fingerprint',
  title: 'Test runtime signature',
  description: 'The test runtime is identifiable in the bundle.',
  defaultSeverity: 'low',
}

const SECRET = 'sk_live_42'
const SOURCE_LINE = 'export const originalSourceLine = 1'
// A home directory that fits into the 40 characters a snippet keeps around a match.
const HOME = homedir()
const HOME_FITS = HOME.length > 2 && HOME.length <= 30

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-report-evidence-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

/** Audits `root` with one signature that also searches source maps, as a custom catalog may. */
async function audit(): Promise<Report> {
  const build = await createBuildContext({ rootDir: root })
  const result = await runAudit({
    registry: createAnalyzerRegistry([
      createFingerprintAnalyzer({
        id: 'test-fingerprint',
        required: true,
        rules: [RULE],
        signatures: [
          {
            id: 'test-global',
            ruleId: RULE.id,
            description: 'The test runtime global is present.',
            artifactKinds: ['script', 'sourcemap'],
            pattern: '__TEST__',
            confidence: 'high',
            runtimeRequired: false,
          },
        ],
      }),
    ]),
    build,
    config: resolveConfig(),
  })
  return createReport({ build, audit: result, secrets: [SECRET] })
}

describe('evidence snippets from createReport to the HTML report', () => {
  beforeEach(() => {
    write({
      'app.js': `k="${SECRET}";__TEST__=1;</pre><script>x</script>${HOME_FITS ? `h="${HOME}"` : ''}`,
      'app.js.map': JSON.stringify({
        version: 3,
        sources: ['src/main.js'],
        sourcesContent: [`${SOURCE_LINE}; __TEST__ = 1`],
        mappings: '',
      }),
    })
  })

  it('keeps the snippet of a deployed artifact, redacted, with its location', async () => {
    const report = await audit()
    const evidence = (report.audit?.findings[0]?.finding.evidence ?? []).filter(
      (item) => item.kind === 'snippet',
    )

    expect(evidence).toHaveLength(1)
    expect(evidence[0]).toMatchObject({ kind: 'snippet', location: { file: 'app.js' } })
    const text = (evidence[0] as { text: string }).text
    expect(text).toContain('k="[REDACTED]";__TEST__=1;</pre><script>x</script>')
    expect(text).not.toContain(SECRET)
    if (HOME_FITS) {
      // The snippet keeps 40 characters after the match, which cut the home
      // directory: the part at the edge is masked too, by the token of the
      // longest local directory it starts.
      expect(text).toMatch(/h="(?:~|<cwd>|<build>)$/)
      expect(text).not.toContain(HOME.slice(0, 4))
    }
  })

  it('removes the snippet of a source map, which can contain original sources', async () => {
    const report = await audit()

    expect(report.diagnostics).toContainEqual({
      level: 'warning',
      code: 'evidence-removed',
      message:
        'Removed a snippet of rule "fingerprint/test-runtime" from the report, because it quotes a source map, which can contain original sources.',
    })
    expect(formatJsonReport(report)).not.toContain(SOURCE_LINE)
  })

  it('shows the redacted snippet in the HTML report, escaped, and nothing forbidden', async () => {
    const html = formatHtmlReport(await audit())

    expect(htmlProblems(html)).toEqual([])
    expect(html).toContain(
      '<li>Snippet in <code>app.js:1:16</code>:<pre><code>k=&quot;[REDACTED]&quot;;__TEST__=1;&lt;/pre&gt;&lt;script&gt;x&lt;/script&gt;',
    )
    for (const forbidden of [SECRET, SOURCE_LINE, root, 'sourcesContent', '<script']) {
      expect(html).not.toContain(forbidden)
    }
    if (HOME_FITS) {
      expect(html).not.toContain(HOME.slice(0, 4))
    }
  })
})

describe('createSanitizer().snippet: parts cut at the edges of an excerpt', () => {
  const sanitize = createSanitizer({ rootDir: '/srv/app/dist', secrets: ['sk_live_1234'] })

  it.each([
    ['the start of the build directory at the end', 'x="/srv/ap', 'x="<build>'],
    ['the end of the build directory at the start', 'p/dist/a.js"', '<build>/a.js"'],
    ['the start of a secret at the end', 'k="sk_li', 'k="[REDACTED]'],
    ['the end of a secret at the start', '1234";go()', '[REDACTED]";go()'],
    [
      'a whole directory and secret, as text() does',
      '"/srv/app/dist/a.js" sk_live_1234',
      '"<build>/a.js" [REDACTED]',
    ],
  ])('masks %s', (_case, value, masked) => {
    expect(sanitize.snippet(value)).toBe(masked)
  })

  it.each([
    ['a directory part without a separator', 'dist" + x'],
    ['a part shorter than 4 characters', 'x="/sr'],
    ['a secret part shorter than 4 characters', '234";go()'],
    ['text in the middle only', 'a /srv/ap b'],
  ])('keeps %s', (_case, value) => {
    expect(sanitize.snippet(value)).toBe(value)
  })

  it('leaves other text fields as they were', () => {
    expect(sanitize.text('x="/srv/ap')).toBe('x="/srv/ap')
  })
})

describe('createSanitizer().snippet: the user name of the home directory', () => {
  const sanitize = createSanitizer({
    rootDir: '/srv/app/dist',
    secrets: [],
    home: '/home/alicesmith',
  })

  it.each([
    ['in the middle, between quotes', 'a("alicesmith") b', 'a("<user>") b'],
    ['without a path separator', 'built by alicesmith, 2026', 'built by <user>, 2026'],
    ['cut at the end of the excerpt', 'author="alices', 'author="<user>'],
    ['cut at the start of the excerpt', 'esmith";go()', '<user>";go()'],
    ['whole, in its home directory, as before', 'h="/home/alicesmith/x"', 'h="~/x"'],
  ])('masks it %s', (_case, value, masked) => {
    expect(sanitize.snippet(value)).toBe(masked)
  })

  it.each([
    ['inside an identifier', 'xalicesmithy=alicesmithFoo'],
    ['ordinary words in the middle that are parts of it', 'a smith and an alice here'],
    ['a part shorter than 4 characters at an edge', 'ith";go()'],
  ])('keeps %s', (_case, value) => {
    expect(sanitize.snippet(value)).toBe(value)
  })

  it.each([
    ['a generic account', '/root', 'nuxt-root-element root'],
    ['a CI account', '/home/runner', 'testRunner runner'],
    ['a name shorter than 4 characters', '/home/bob', 'bob said'],
  ])('does not mask %s, which would mask ordinary words', (_case, home, value) => {
    expect(createSanitizer({ rootDir: '/srv/app/dist', secrets: [], home }).snippet(value)).toBe(
      value,
    )
  })

  it('masks a word at an edge that may be a cut part of it, to be safe', () => {
    // At an edge, a cut name and an ordinary word cannot be told apart.
    expect(sanitize.snippet('a smith and an alice')).toBe('a smith and an <user>')
  })

  it('leaves other text fields as they were', () => {
    expect(sanitize.text('built by alicesmith')).toBe('built by alicesmith')
  })
})

// The user name of this machine, when the sanitizer masks it (see userName in sanitize.ts).
const USER = basename(HOME)
const GENERIC = [
  'admin',
  'administrator',
  'app',
  'build',
  'builder',
  'circleci',
  'default',
  'docker',
  'guest',
  'jenkins',
  'node',
  'root',
  'runner',
  'ubuntu',
  'user',
  'vagrant',
]
const USER_MASKED = USER.length >= 6 && !GENERIC.includes(USER.toLowerCase())

describe.skipIf(!USER_MASKED)(
  'the local user name from createReport to the HTML report (skipped for a generic or short account name, which is not masked)',
  () => {
    beforeEach(() => {
      write({
        // In the middle, without a path separator.
        'a.js': `by ${USER},__TEST__=1;`,
        // Cut at the end: the 40 characters after the match end inside the name.
        'b.js': `__TEST__=2;${'y'.repeat(29)} ${USER}`,
        // Cut at the start: the 40 characters before the match start inside the name.
        'c.js': `${USER} ${'z'.repeat(34)}__TEST__=3;`,
        // A snippet without the name stays as it was.
        'd.js': 'const safe=1;__TEST__=4;',
      })
    })

    it('masks the name, whole or cut, and keeps the rest of every snippet', async () => {
      const report = await audit()
      const snippets = (report.audit?.findings[0]?.finding.evidence ?? [])
        .filter((item) => item.kind === 'snippet')
        .map((item) => (item as { text: string }).text)

      expect(snippets).toEqual([
        'by <user>,__TEST__=1;',
        `__TEST__=2;${'y'.repeat(29)} <user>`,
        `<user> ${'z'.repeat(34)}__TEST__=3;`,
        'const safe=1;__TEST__=4;',
      ])
    })

    it('shows no part of the name in a valid HTML report', async () => {
      const html = formatHtmlReport(await audit())

      expect(htmlProblems(html)).toEqual([])
      expect(html).toContain('<pre><code>by &lt;user&gt;,__TEST__=1;</code></pre>')
      expect(html).toContain('<pre><code>const safe=1;__TEST__=4;</code></pre>')
      expect(html).not.toContain(USER)
      // Parts of the name in the snippets; elsewhere a part such as "devi" may be an
      // ordinary word, e.g. in device-width.
      const snippets = [...html.matchAll(/<pre><code>([^<]*)<\/code><\/pre>/g)].map(
        ([, text]) => text ?? '',
      )
      expect(snippets).toHaveLength(4)
      for (const text of snippets) {
        for (let n = 4; n < USER.length; n += 1) {
          expect(text).not.toContain(USER.slice(0, n))
          expect(text).not.toContain(USER.slice(USER.length - n))
        }
      }
    })
  },
)
