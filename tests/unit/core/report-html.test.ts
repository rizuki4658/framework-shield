// Phase 9 STEP 3: the HTML report.

import { createHash } from 'node:crypto'
import { createReport, formatHtmlReport, measureBundleMetrics } from '@framework-shield/core'
import type { AuditFinding, BundleMetrics, Diagnostic, Report } from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'
import { htmlProblems, styleSheet } from '../helpers/html.js'
import { memoryBuild } from '../helpers/memory-build.js'

// Counts every call into zlib and the file system, to show that formatting
// neither compresses nor reads anything.
const calls = vi.hoisted(() => ({ count: 0 }))
async function counted<T extends object>(original: T): Promise<T> {
  const wrapped = { ...original } as Record<string, unknown>
  for (const [name, value] of Object.entries(original)) {
    if (typeof value === 'function' && /^[a-z]/.test(name)) {
      wrapped[name] = (...args: unknown[]) => {
        calls.count += 1
        return (value as (...args: unknown[]) => unknown)(...args)
      }
    }
  }
  return Promise.resolve(wrapped as T)
}
vi.mock('node:zlib', async (importOriginal) => counted(await importOriginal<object>()))
vi.mock('node:fs', async (importOriginal) => counted(await importOriginal<object>()))
vi.mock('node:fs/promises', async (importOriginal) => counted(await importOriginal<object>()))

const ESC = '\u001B'

const build = memoryBuild([
  { path: 'index.html', kind: 'html', content: '<!doctype html><title>x</title>' },
  { path: 'assets/app.js', kind: 'script', content: 'console.log("app");'.repeat(100) },
])

function finding(
  severity: AuditFinding['severity'],
  ruleId: string,
  extra: Partial<AuditFinding['finding']> = {},
  override?: AuditFinding['override'],
): AuditFinding {
  return {
    analyzerId: ruleId.split('/')[0] ?? '',
    finding: {
      ruleId,
      pillar: 'hardening',
      message: `Message of ${ruleId}.`,
      severity: severity === 'critical' ? 'high' : severity,
      confidence: 'high',
      ...extra,
    } as AuditFinding['finding'],
    severity,
    ...(override === undefined ? {} : { override }),
  }
}

/** A report as a reader of a report file sees it: values may be outside the types. */
function report(
  options: {
    findings?: AuditFinding[]
    metrics?: BundleMetrics
    diagnostics?: Diagnostic[]
    analyzerDiagnostics?: Diagnostic[]
    reason?: string
    generatedAt?: string
  } = {},
): Report {
  const base = createReport({ build })
  const failBuild = options.reason !== undefined
  return {
    ...base,
    outcome: failBuild
      ? {
          failBuild: true,
          reasons: [{ code: 'audit-failed', message: options.reason, failOn: 'high', findings: 1 }],
        }
      : base.outcome,
    ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
    audit: {
      status: failBuild ? 'failed' : 'passed',
      failOn: 'high',
      analyzers: [
        {
          analyzerId: 'metadata',
          required: true,
          status: 'completed',
          diagnostics: options.analyzerDiagnostics ?? [],
        },
      ],
      findings: options.findings ?? [],
      diagnostics: [],
      unknownRuleIds: [],
    },
    diagnostics: options.diagnostics ?? [],
    timings: {
      ...base.timings,
      ...(options.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }),
    },
  } as unknown as Report
}

const diagnostic = (code: string, message: string, file?: string): Diagnostic =>
  ({ level: 'warning', code, message, ...(file === undefined ? {} : { file }) }) as Diagnostic

describe('formatHtmlReport: the document', () => {
  const document = formatHtmlReport(
    report({
      findings: [finding('high', 'hardening/a'), finding('informational', 'fingerprint/b')],
      reason: 'The audit found 1 finding at or above "high".',
    }),
  )

  it('is one valid document of the expected tags and attributes', () => {
    expect(htmlProblems(document)).toEqual([])
    expect(document.endsWith('</html>\n')).toBe(true)
  })

  it('allows only its own style sheet in the Content Security Policy', () => {
    const hash = createHash('sha256').update(styleSheet(document)).digest('base64')

    expect(document).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'sha256-${hash}'; img-src 'none'; base-uri 'none'; form-action 'none'">`,
    )
    expect(document).toContain('<meta name="referrer" content="no-referrer">')
    expect(document).toContain('<meta name="robots" content="noindex">')
  })

  it('declares the policy before the style sheet, and blocks scripts and images', () => {
    const head = document.slice(0, document.indexOf('</head>'))
    const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(head)

    expect(policy).not.toBeNull()
    expect(head.indexOf(policy?.[0] ?? '')).toBeLessThan(head.indexOf('<style>'))
    expect((policy?.[1] ?? '').split('; ')).toEqual([
      "default-src 'none'",
      "script-src 'none'",
      expect.stringMatching(/^style-src 'sha256-[A-Za-z0-9+/]+={0,2}'$/),
      "img-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ])
  })

  it('shows folded content when printed, and only then', () => {
    const css = styleSheet(document)
    const print = /@media print \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    const screen = css.replace(/@media print \{[\s\S]*?\n\}/, '')

    expect(print).toContain('details > * { display: block; }')
    expect(print).toContain(
      'details::details-content { display: contents; content-visibility: visible; }',
    )
    expect(screen).not.toContain('details')
    // Informational findings, the only folded part, start open.
    expect(document).toContain('<details open>')
  })

  it('states only what the report guarantees about privacy', () => {
    expect(document).toContain(
      'No absolute filesystem paths or full source files are embedded. Evidence snippets, when present, are redacted.',
    )
    expect(document).not.toMatch(/no source contents/i)
  })

  it('has no script, event handler, link, or external resource', () => {
    expect(document).not.toMatch(/<script|<link|<img|<iframe|<form|<a\b/i)
    expect(document).not.toMatch(/\s(?:on[a-z]+|href|src|action|style)=/i)
    expect(document).not.toMatch(/https?:\/\/|url\(|@import/i)
  })

  it('shows the result, the reasons, and the summary values', () => {
    expect(document).toContain('<title>Framework Shield report: fail</title>')
    expect(document).toContain('<p class="result fail">Result: <strong>fail</strong></p>')
    expect(document).toContain(
      '<ul class="reasons">\n<li>The audit found 1 finding at or above &quot;high&quot;.</li>\n</ul>',
    )
    expect(document).toContain(
      [
        '<dl class="overview">',
        '<dt>Audit</dt><dd>failed (fail on: high)</dd>',
        '<dt>Findings</dt><dd>2 (critical 0, high 1, medium 0, low 0, informational 1)</dd>',
        '<dt>Optimization</dt><dd>not run</dd>',
        '<dt>Schema version</dt><dd>2</dd>',
        '</dl>',
      ].join('\n'),
    )
  })

  it('shows generatedAt only when the report has it', () => {
    expect(document).not.toContain('Generated at')
    expect(formatHtmlReport(report({ generatedAt: '2026-12-29T08:00:00.000Z' }))).toContain(
      '<dt>Generated at</dt><dd>2026-12-29T08:00:00.000Z</dd>',
    )
  })

  it('has no durations, so the same report gives the same document', async () => {
    const value = report({
      findings: [finding('high', 'hardening/a')],
      metrics: await measureBundleMetrics(build),
    })
    const timed = {
      ...value,
      timings: { analyzers: [{ analyzerId: 'metadata', durationMs: 12.5 }], optimizers: [] },
    } as Report

    expect(formatHtmlReport(value)).toBe(formatHtmlReport(value))
    expect(formatHtmlReport(timed)).toBe(formatHtmlReport(value))
    expect(formatHtmlReport(timed)).not.toContain('12.5')
  })

  it('neither compresses nor reads a file', async () => {
    const value = report({
      findings: [finding('high', 'hardening/a')],
      metrics: await measureBundleMetrics(build, { brotli: true }),
    })
    calls.count = 0
    formatHtmlReport(value)

    expect(calls.count).toBe(0)
  })
})

describe('formatHtmlReport: findings', () => {
  it('groups findings by severity, critical first, informational folded and open', () => {
    const document = formatHtmlReport(
      report({
        findings: [
          finding('critical', 'hardening/a'),
          finding('high', 'hardening/b'),
          finding('medium', 'hardening/c'),
          finding('low', 'hardening/d'),
          finding('informational', 'fingerprint/e'),
        ],
      }),
    )
    const headings = [...document.matchAll(/<h3 id="severity-([a-z]+)"[^>]*>([^<]+)<\/h3>/g)].map(
      ([, id, text]) => `${String(id)}: ${String(text)}`,
    )

    expect(headings).toEqual([
      'critical: Critical (1)',
      'high: High (1)',
      'medium: Medium (1)',
      'low: Low (1)',
      'informational: Informational (1)',
    ])
    expect(document).toContain(
      '<details open><summary><h3 id="severity-informational" class="label informational">Informational (1)</h3></summary>',
    )
    expect(document.match(/<details/g)).toHaveLength(1)
  })

  it('shows the facts, the message, the remediation, the override, and every evidence', () => {
    const document = formatHtmlReport(
      report({
        findings: [
          finding(
            'high',
            'hardening/a',
            {
              location: { file: 'assets/app.js', line: 3, column: 14 },
              remediation: {
                summary: 'Remove it.',
                safety: 'review',
                docsUrl: 'https://example.test/docs',
              },
              evidence: [
                { kind: 'snippet', text: 'x()', location: { file: 'assets/app.js', line: 3 } },
                { kind: 'snippet', text: 'y()' },
                {
                  kind: 'measurement',
                  metric: 'gzip size',
                  value: 2048,
                  unit: 'bytes',
                  limit: 1024,
                },
                { kind: 'measurement', metric: 'files', value: 3, unit: 'count' },
                { kind: 'artifact', path: 'assets/app.js.map' },
              ],
            } as Partial<AuditFinding['finding']>,
            { source: 'config', from: 'low', to: 'high' },
          ),
        ],
      }),
    )

    expect(document).toContain(
      [
        '<article class="finding high">',
        '<h4><code>hardening/a</code></h4>',
        '<dl class="facts"><dt>Location</dt><dd><code>assets/app.js:3:14</code></dd><dt>Pillar</dt><dd>hardening</dd><dt>Confidence</dt><dd>high</dd><dt>Severity</dt><dd>high, set by config (was low)</dd></dl>',
        '<p>Message of hardening/a.</p>',
        '<p><strong>Fix (review):</strong> Remove it.</p>',
        '<p class="muted">Documentation: <code>https://example.test/docs</code></p>',
        '<ul class="evidence">',
        '<li>Snippet in <code>assets/app.js:3</code>:<pre><code>x()</code></pre></li>',
        '<li>Snippet:<pre><code>y()</code></pre></li>',
        '<li>Measurement: gzip size 2048 bytes, limit 1024 bytes</li>',
        '<li>Measurement: files 3 count</li>',
        '<li>Artifact: <code>assets/app.js.map</code></li>',
        '</ul>',
        '</article>',
      ].join('\n'),
    )
    // The documentation URL is text, never a link.
    expect(document).not.toContain('href')
  })

  it('says when there are no findings, and when the audit did not run', () => {
    expect(formatHtmlReport(report())).toContain('<p>No findings.</p>')
    const withoutAudit: Report = { ...report(), audit: undefined } as unknown as Report
    expect(formatHtmlReport(withoutAudit)).toContain('<p>The audit was not run.</p>')
  })
})

describe('formatHtmlReport: bundle and diagnostics', () => {
  it('shows raw and gzip sizes, Brotli only when measured, exact bytes as titles', async () => {
    const gzipOnly = formatHtmlReport(report({ metrics: await measureBundleMetrics(build) }))
    const withBrotli = formatHtmlReport(
      report({ metrics: await measureBundleMetrics(build, { brotli: true }) }),
    )

    expect(gzipOnly).toContain('Gzip level 9, Brotli not measured.')
    expect(gzipOnly).not.toContain('<th scope="col" class="number">Brotli</th>')
    expect(gzipOnly).toContain(
      '<tr><th scope="row">script</th><td class="number">1</td><td class="number" title="1900 bytes">1.9 kB</td>',
    )
    expect(withBrotli).toContain('Gzip level 9, Brotli quality 11.')
    expect(withBrotli).toContain('<th scope="col" class="number">Brotli</th>')
    expect(withBrotli).toMatch(
      /Compressed sizes measured with Node\.js [^,]+, zlib [^,]+, Brotli [^.]+(?:\.[^.]+)*\.<\/p>/,
    )
    expect(formatHtmlReport(report())).not.toContain('id="bundle"')
  })

  it('lists the diagnostics of the optimization and its optimizers', () => {
    const document = formatHtmlReport({
      ...report(),
      optimization: {
        mode: 'dry-run',
        status: 'completed',
        optimizers: [
          {
            optimizerId: 'minify',
            status: 'completed',
            diagnostics: [diagnostic('skipped-file', 'Skipped.', 'a.js')],
          },
        ],
        changes: [],
        files: [],
        diagnostics: [diagnostic('write-skipped', 'Dry run.')],
      },
    } as unknown as Report)

    expect(document).toContain('<h2 id="diagnostics">Diagnostics (2)</h2>')
    expect(document).toContain('<td>optimization</td><td>Dry run.</td>')
    expect(document).toContain(
      '<td><code>skipped-file</code></td><td><code>a.js</code></td><td>optimizer minify</td>',
    )
  })

  it('lists every diagnostic with its source', () => {
    const document = formatHtmlReport(
      report({
        diagnostics: [diagnostic('path-removed', 'A path was removed.')],
        analyzerDiagnostics: [diagnostic('parse-error', 'Could not parse.', 'assets/app.js')],
      }),
    )

    expect(document).toContain('<h2 id="diagnostics">Diagnostics (2)</h2>')
    expect(document).toContain(
      '<tr><td>warning</td><td><code>path-removed</code></td><td></td><td>report</td><td>A path was removed.</td></tr>',
    )
    expect(document).toContain(
      '<tr><td>warning</td><td><code>parse-error</code></td><td><code>assets/app.js</code></td><td>analyzer metadata</td><td>Could not parse.</td></tr>',
    )
    expect(formatHtmlReport(report())).not.toContain('Diagnostics')
  })
})

describe('formatHtmlReport: hostile report text', () => {
  const HOSTILE = `<script>alert(1)</script>"onerror='x' & </code></pre>${ESC}[31m\n\r\t\u0085`
  const document = formatHtmlReport(
    report({
      reason: `Reason ${HOSTILE}`,
      findings: [
        finding('high', `hardening/${HOSTILE}`, {
          message: `Message ${HOSTILE}`,
          location: { file: `assets/${HOSTILE}.js`, line: 1 },
          remediation: {
            summary: `Fix ${HOSTILE}`,
            safety: 'safe',
            docsUrl: 'javascript:alert(1)',
          },
          evidence: [
            { kind: 'snippet', text: `Snippet ${HOSTILE}`, location: { file: `s${HOSTILE}` } },
            { kind: 'measurement', metric: `Metric ${HOSTILE}`, value: 1, unit: 'count' },
            { kind: 'artifact', path: `a${HOSTILE}` },
          ],
        } as Partial<AuditFinding['finding']>),
      ],
      diagnostics: [diagnostic(`code${HOSTILE}`, `Diagnostic ${HOSTILE}`, `file${HOSTILE}`)],
    }),
  )

  it('cannot add a tag, an attribute, or a line', () => {
    expect(htmlProblems(document)).toEqual([])
    // Escaped text such as &quot;onerror= is harmless; an attribute would follow white space.
    // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
    expect(document).not.toMatch(/<script|\son[a-z]+=|\u001B/i)
    const codes = Array.from(document, (character) => character.charCodeAt(0))
    expect(
      codes.filter((code) => (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f)),
    ).toEqual([])
  })

  it('shows the text escaped: control characters as \\xHH, then entities', () => {
    const escaped =
      '&lt;script&gt;alert(1)&lt;/script&gt;&quot;onerror=&#39;x&#39; &amp; &lt;/code&gt;&lt;/pre&gt;\\x1B[31m\\x0A\\x0D\\x09\\x85'

    expect(document.split(escaped).length - 1).toBe(12)
    expect(document).toContain(`<li>Reason ${escaped}</li>`)
    expect(document).toContain(
      `<p class="muted">Documentation: <code>javascript:alert(1)</code></p>`,
    )
  })
})
