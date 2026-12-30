import { createHash } from 'node:crypto'
import type { AuditFinding } from '../analysis/audit.js'
import type { MetricsTotal } from '../performance/bundle.js'
import { SEVERITIES } from '../types/classification.js'
import type { Severity } from '../types/classification.js'
import type { Diagnostic, Evidence } from '../types/finding.js'
import { printable, summaryLines } from './format.js'
import type { ReportBudgets, ReportExposure } from './assessment.js'
import type { Report, ReportMetrics } from './report.js'
import { CATEGORIES, exposureNote, formatLocation, formatSize, HEADINGS } from './terminal.js'

// Fixed: the Content Security Policy allows exactly this style sheet by its hash.
const CSS = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --bg: #ffffff; --card: #f6f8fa; --line: #d1d9e0;
  --critical: #a40e26; --high: #cf222e; --medium: #9a6700; --low: #0969da; --informational: #59636e; --pass: #1a7f37; --fail: #cf222e; }
@media (prefers-color-scheme: dark) {
  :root { --fg: #f0f6fc; --muted: #9198a1; --bg: #0d1117; --card: #151b23; --line: #3d444d;
    --critical: #ff7b72; --high: #ff7b72; --medium: #d29922; --low: #58a6ff; --informational: #9198a1; --pass: #3fb950; --fail: #ff7b72; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { font-size: 1.6rem; margin: 0 0 .5rem; }
h2 { font-size: 1.25rem; margin: 2rem 0 .75rem; border-bottom: 1px solid var(--line); padding-bottom: .25rem; }
h3 { font-size: 1.05rem; margin: 1.25rem 0 .5rem; display: inline; }
h4 { font-size: 1rem; margin: 0 0 .25rem; overflow-wrap: anywhere; }
code, pre { font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
pre { white-space: pre-wrap; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: .5rem; margin: .25rem 0; }
.result { font-size: 1.15rem; margin: 0 0 .5rem; }
.result strong { padding: 0 .5rem; border-radius: 6px; color: var(--bg); }
.pass strong { background: var(--pass); }
.fail strong { background: var(--fail); }
dl.overview { display: grid; grid-template-columns: max-content 1fr; gap: .15rem 1rem; margin: 1rem 0 0; }
dl.overview dt, dl.facts dt { color: var(--muted); }
dl.overview dd, dl.facts dd { margin: 0; }
dl.facts { display: grid; grid-template-columns: max-content 1fr; gap: 0 1rem; margin: .25rem 0; }
.finding { background: var(--card); border: 1px solid var(--line); border-left: 4px solid var(--severity); border-radius: 6px; padding: .75rem 1rem; margin: .5rem 0; }
.finding p { margin: .35rem 0; }
.label { display: inline-block; min-width: 7.5rem; font-weight: 600; color: var(--severity); }
.critical { --severity: var(--critical); }
.high { --severity: var(--high); }
.medium { --severity: var(--medium); }
.low { --severity: var(--low); }
.informational { --severity: var(--informational); }
summary { cursor: pointer; margin: 1.25rem 0 .5rem; }
ul.evidence { margin: .25rem 0; padding-left: 1.25rem; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: .3rem .6rem; border-bottom: 1px solid var(--line); vertical-align: top; }
td.number, th.number { text-align: right; font-variant-numeric: tabular-nums; }
.muted, footer { color: var(--muted); }
footer { margin-top: 2.5rem; font-size: .9rem; }
@media print {
  body { background: none; color: #000; }
  .finding { background: none; break-inside: avoid; }
  summary { list-style: none; }
  details > * { display: block; }
  details::details-content { display: contents; content-visibility: visible; }
}
`

const CSP = [
  "default-src 'none'",
  "script-src 'none'",
  `style-src 'sha256-${createHash('sha256').update(CSS).digest('base64')}'`,
  "img-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

// What the report guarantees, and no more: snippets are excerpts, not files.
const PRIVACY =
  'No absolute filesystem paths or full source files are embedded. Evidence snippets, when present, are redacted.'

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/**
 * Report text for HTML content and attribute values: control characters as
 * `\xHH` first, then the five characters with a meaning in HTML as entities.
 */
function html(text: string): string {
  return printable(text).replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character)
}

function overview(report: Report): string[] {
  // The same values as the text summary, escaped for HTML: "Label: value".
  const lines = summaryLines(report, html)
  const result = lines.length - report.outcome.reasons.length - 1
  return [
    '<dl class="overview">',
    ...lines.slice(1, result).map((line) => {
      const colon = line.indexOf(': ')
      return `<dt>${line.slice(0, colon)}</dt><dd>${line.slice(colon + 2)}</dd>`
    }),
    `<dt>Schema version</dt><dd>${html(String(report.schemaVersion))}</dd>`,
    ...(report.timings.generatedAt === undefined
      ? []
      : [`<dt>Generated at</dt><dd>${html(report.timings.generatedAt)}</dd>`]),
    '</dl>',
  ]
}

function header(report: Report): string[] {
  const result = report.outcome.failBuild ? 'fail' : 'pass'
  const { reasons } = report.outcome
  return [
    '<header>',
    '<h1>Framework Shield report</h1>',
    `<p class="result ${result}">Result: <strong>${result}</strong></p>`,
    ...(reasons.length === 0
      ? []
      : [
          '<ul class="reasons">',
          ...reasons.map((reason) => `<li>${html(reason.message)}</li>`),
          '</ul>',
        ]),
    ...overview(report),
    '</header>',
  ]
}

function evidenceItem(evidence: Evidence): string {
  switch (evidence.kind) {
    case 'snippet': {
      const where =
        evidence.location === undefined
          ? ''
          : ` in <code>${html(formatLocation(evidence.location))}</code>`
      return `<li>Snippet${where}:<pre><code>${html(evidence.text)}</code></pre></li>`
    }
    case 'measurement': {
      const unit = html(evidence.unit)
      const limit =
        evidence.limit === undefined ? '' : `, limit ${html(String(evidence.limit))} ${unit}`
      return `<li>Measurement: ${html(evidence.metric)} ${html(String(evidence.value))} ${unit}${limit}</li>`
    }
    case 'artifact':
      return `<li>Artifact: <code>${html(evidence.path)}</code></li>`
  }
}

function findingArticle(item: AuditFinding): string[] {
  const { finding, override } = item
  const facts = [
    ...(finding.location === undefined
      ? []
      : [`<dt>Location</dt><dd><code>${html(formatLocation(finding.location))}</code></dd>`]),
    `<dt>Pillar</dt><dd>${html(finding.pillar)}</dd>`,
    `<dt>Confidence</dt><dd>${html(finding.confidence)}</dd>`,
    ...(override === undefined
      ? []
      : [
          `<dt>Severity</dt><dd>${html(item.severity)}, set by config (was ${html(override.from)})</dd>`,
        ]),
  ]
  const { remediation, evidence = [] } = finding
  return [
    `<article class="finding ${item.severity}">`,
    `<h4><code>${html(finding.ruleId)}</code></h4>`,
    `<dl class="facts">${facts.join('')}</dl>`,
    `<p>${html(finding.message)}</p>`,
    ...(remediation === undefined
      ? []
      : [
          `<p><strong>Fix (${html(remediation.safety)}):</strong> ${html(remediation.summary)}</p>`,
          // Shown as text, never as a link: a report must not lead anywhere.
          ...(remediation.docsUrl === undefined
            ? []
            : [`<p class="muted">Documentation: <code>${html(remediation.docsUrl)}</code></p>`]),
        ]),
    ...(evidence.length === 0
      ? []
      : ['<ul class="evidence">', ...evidence.map(evidenceItem), '</ul>']),
    '</article>',
  ]
}

function findingsSection(report: Report): string[] {
  const findings = report.audit?.findings ?? []
  const groups = [...SEVERITIES].reverse().flatMap((severity: Severity) => {
    const matching = findings.filter((finding) => finding.severity === severity)
    if (matching.length === 0) {
      return []
    }
    const heading = `<h3 id="severity-${severity}" class="label ${severity}">${HEADINGS[severity]} (${String(matching.length)})</h3>`
    const articles = matching.flatMap(findingArticle)
    // Without JavaScript: informational findings can be folded, and start open.
    return severity === 'informational'
      ? [
          `<section aria-labelledby="severity-${severity}">`,
          `<details open><summary>${heading}</summary>`,
          ...articles,
          '</details>',
          '</section>',
        ]
      : [`<section aria-labelledby="severity-${severity}">`, heading, ...articles, '</section>']
  })
  return [
    '<section aria-labelledby="findings">',
    '<h2 id="findings">Findings</h2>',
    ...(report.audit === undefined
      ? ['<p>The audit was not run.</p>']
      : groups.length === 0
        ? ['<p>No findings.</p>']
        : groups),
    '</section>',
  ]
}

function sizeCell(bytes: number): string {
  return `<td class="number" title="${String(bytes)} bytes">${formatSize(bytes)}</td>`
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** The color class of an exposure level or a budget status; the text says it too. */
const LEVEL_CLASS: Readonly<Record<string, string>> = {
  high: 'high',
  medium: 'medium',
  low: 'low',
  exceeded: 'high',
}

function exposureSection(exposure: ReportExposure): string[] {
  const level = exposure.level === 'not-assessed' ? 'not assessed' : exposure.level
  const note = exposureNote(exposure)
  return [
    '<section aria-labelledby="exposure">',
    '<h2 id="exposure">Exposure</h2>',
    `<p>Level: <strong class="label ${LEVEL_CLASS[exposure.level] ?? 'informational'}">${html(level)}</strong>${
      exposure.partial ? ' (partial)' : ''
    }</p>`,
    ...(note === undefined ? [] : [`<p class="muted">${html(note)}</p>`]),
    ...(exposure.frameworks.length === 0
      ? []
      : [
          `<p>Frameworks: ${exposure.frameworks
            .map(
              (framework) =>
                `${html(framework.framework)} (${html(framework.confidence)}, ${plural(framework.signatures.length, 'signature')})`,
            )
            .join(', ')}</p>`,
        ]),
    ...(exposure.signals.length === 0
      ? []
      : [
          '<table>',
          '<thead><tr><th scope="col">Level</th><th scope="col">Rule</th><th scope="col" class="number">Findings</th><th scope="col">Runtime</th></tr></thead>',
          '<tbody>',
          ...exposure.signals.map(
            (signal) =>
              `<tr><td class="label ${LEVEL_CLASS[signal.level] ?? ''}">${html(signal.level)}</td><td><code>${html(signal.ruleId)}</code></td><td class="number">${String(signal.findings)}</td><td>${
                signal.runtimeRequired === true ? 'required' : ''
              }</td></tr>`,
          ),
          '</tbody>',
          '</table>',
        ]),
    ...(exposure.disabledRules.length === 0
      ? []
      : [`<p class="muted">Rules turned off: ${html(exposure.disabledRules.join(', '))}</p>`]),
    ...(exposure.incompleteAnalyzers.length === 0
      ? []
      : [
          `<p class="muted">Analyzers not completed: ${html(exposure.incompleteAnalyzers.join(', '))}</p>`,
        ]),
    '</section>',
  ]
}

function budgetsSection(budgets: ReportBudgets): string[] {
  const sizes = budgets.compression === 'none' ? 'raw' : budgets.compression
  const status = (value: string) => (value === 'not-measured' ? 'not measured' : value)
  return [
    '<section aria-labelledby="budgets">',
    '<h2 id="budgets">Budgets</h2>',
    `<p>${html(sizes)} sizes: <strong class="label ${LEVEL_CLASS[budgets.status] ?? 'informational'}">${html(status(budgets.status))}</strong></p>`,
    '<table>',
    '<thead><tr><th scope="col">Budget</th><th scope="col">Status</th><th scope="col" class="number">Measured</th><th scope="col" class="number">Limit</th></tr></thead>',
    '<tbody>',
    ...budgets.limits.map(
      (limit) =>
        `<tr><th scope="row">${html(`${limit.scope} ${limit.kind}`)}</th><td class="${LEVEL_CLASS[limit.status] ?? ''}">${html(status(limit.status))}</td>${
          limit.measured !== undefined
            ? sizeCell(limit.measured)
            : `<td class="number">${limit.violations !== undefined ? plural(limit.violations, 'file') : '-'}</td>`
        }${sizeCell(limit.limit)}</tr>`,
    ),
    '</tbody>',
    '</table>',
    '</section>',
  ]
}

function bundleSection(metrics: ReportMetrics): string[] {
  const brotli = metrics.runtime.brotliQuality !== undefined
  const row = (name: string, total: MetricsTotal): string =>
    `<tr><th scope="row">${name}</th><td class="number">${String(total.artifacts)}</td>${sizeCell(total.raw)}${sizeCell(total.gzip)}${
      brotli && total.brotli !== undefined ? sizeCell(total.brotli) : ''
    }</tr>`
  return [
    '<section aria-labelledby="bundle">',
    '<h2 id="bundle">Bundle</h2>',
    `<p class="muted">Without source maps. Gzip level ${html(String(metrics.runtime.gzipLevel))}, ${
      brotli
        ? `Brotli quality ${html(String(metrics.runtime.brotliQuality))}`
        : 'Brotli not measured'
    }. Exact bytes are shown on hover and in the JSON report.</p>`,
    '<table>',
    `<thead><tr><th scope="col">Category</th><th scope="col" class="number">Files</th><th scope="col" class="number">Raw</th><th scope="col" class="number">Gzip</th>${
      brotli ? '<th scope="col" class="number">Brotli</th>' : ''
    }</tr></thead>`,
    '<tbody>',
    ...CATEGORIES.map((category) => row(category, metrics.categories[category])),
    row('all', metrics.all),
    '</tbody>',
    '</table>',
    '</section>',
  ]
}

function diagnosticRows(report: Report): string[] {
  const { audit, optimization } = report
  const row = (diagnostic: Diagnostic, source: string): string =>
    `<tr><td>${html(diagnostic.level)}</td><td><code>${html(diagnostic.code)}</code></td><td>${
      diagnostic.file === undefined ? '' : `<code>${html(diagnostic.file)}</code>`
    }</td><td>${html(source)}</td><td>${html(diagnostic.message)}</td></tr>`
  return [
    ...report.diagnostics.map((diagnostic) => row(diagnostic, 'report')),
    ...(audit?.diagnostics ?? []).map((diagnostic) => row(diagnostic, 'audit')),
    ...(audit?.analyzers ?? []).flatMap((analyzer) =>
      analyzer.diagnostics.map((diagnostic) => row(diagnostic, `analyzer ${analyzer.analyzerId}`)),
    ),
    ...(optimization?.diagnostics ?? []).map((diagnostic) => row(diagnostic, 'optimization')),
    ...(optimization?.optimizers ?? []).flatMap((optimizer) =>
      optimizer.diagnostics.map((diagnostic) =>
        row(diagnostic, `optimizer ${optimizer.optimizerId}`),
      ),
    ),
  ]
}

function diagnosticsSection(report: Report): string[] {
  const rows = diagnosticRows(report)
  if (rows.length === 0) {
    return []
  }
  return [
    '<section aria-labelledby="diagnostics">',
    `<h2 id="diagnostics">Diagnostics (${String(rows.length)})</h2>`,
    '<table>',
    '<thead><tr><th scope="col">Level</th><th scope="col">Code</th><th scope="col">File</th><th scope="col">Source</th><th scope="col">Message</th></tr></thead>',
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>',
    '</section>',
  ]
}

function footer(report: Report): string[] {
  const runtime = report.metrics?.runtime
  const versions =
    runtime === undefined
      ? ''
      : ` Compressed sizes measured with Node.js ${html(runtime.node)}, zlib ${html(runtime.zlib)}${
          runtime.brotli === undefined ? '' : `, Brotli ${html(runtime.brotli)}`
        }.`
  return [
    '<footer>',
    `<p>Framework Shield report, schema version ${html(String(report.schemaVersion))}. ${PRIVACY}${versions}</p>`,
    '</footer>',
  ]
}

/**
 * The report as one self-contained HTML document: the result and the summary
 * values, every finding by severity with its evidence, the bundle metrics, and
 * the diagnostics. Durations are left out, so the same report always gives the
 * same document.
 *
 * Every text of the report is escaped (control characters as `\xHH`, then
 * `& < > " '` as entities). The document has no script, loads nothing, links
 * nowhere, and its Content Security Policy allows only its own style sheet.
 * Reads only the report: no file access, no compression.
 */
export function formatHtmlReport(report: Report): string {
  const result = report.outcome.failBuild ? 'fail' : 'pass'
  return `${[
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="robots" content="noindex">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Framework Shield report: ${result}</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    '<main>',
    ...header(report),
    ...findingsSection(report),
    ...(report.exposure === undefined ? [] : exposureSection(report.exposure)),
    ...(report.budgets === undefined ? [] : budgetsSection(report.budgets)),
    ...(report.metrics === undefined ? [] : bundleSection(report.metrics)),
    ...diagnosticsSection(report),
    ...footer(report),
    '</main>',
    '</body>',
    '</html>',
  ].join('\n')}\n`
}
