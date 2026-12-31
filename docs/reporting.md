# Reporting

`@framework-shield/core` turns the results of one run into a **report**: an immutable, sanitized
model that every output format reads. Phase 2 provided the model, JSON output, and a minimal
plain-text summary; Phase 9 adds bundle metrics (schema version 2), a detailed terminal report, an
HTML report, fingerprint exposure, budget compliance, and reading and comparing reports.

```ts
import {
  createReport,
  formatJsonReport,
  formatTextSummary,
  measureReportMetrics,
} from '@framework-shield/core'

const report = createReport({
  build, // the final build context, after optimizations were applied
  audit, // optional AuditResult
  optimization, // optional OptimizationResult
  metrics: await measureReportMetrics(build), // optional bundle metrics
  secrets: [], // optional exact values to mask
  generatedAt: new Date().toISOString(), // optional; Core never reads the clock
})

process.stdout.write(formatTextSummary(report))
await writeFile('framework-shield-report.json', formatJsonReport(report))
if (report.outcome.failBuild) process.exitCode = 1
```

## Outcome

`report.outcome.failBuild` is the **only** place that decides whether the build fails or the CLI
exits non-zero. Adapters must not evaluate audit or optimization statuses themselves.

| Condition                                                                                       | `failBuild` | Reason code                 |
| ----------------------------------------------------------------------------------------------- | ----------- | --------------------------- |
| Audit `failed` (a finding reaches `failOn`)                                                     | `true`      | `audit-failed`              |
| Audit `incomplete` (a required analyzer failed, or a directory of the output could not be read) | `true`      | `audit-incomplete`          |
| Optimization `error` (the writer failed)                                                        | `true`      | `optimization-write-failed` |
| Audit `passed` or `skipped`                                                                     | `false`     |                             |
| Optimization `completed` or `partial`                                                           | `false`     |                             |

Each reason is structured. `audit-failed` carries `failOn` and the number of findings at or above
it; `audit-incomplete` carries the failed required analyzers (empty when only directories could not be
read; its message names them); `optimization-write-failed` carries
the files that failed to write. Audit reasons come before optimization reasons.

## Structure

| Field           | Content                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | `2`. Incompatible changes require a new version; see [Schema versions](#schema-versions).                     |
| `outcome`       | `failBuild` and `reasons`, described above.                                                                   |
| `build`         | `artifactCount` and `totalSize` of the final output. No directory.                                            |
| `metrics`       | Raw, gzip, and optional Brotli sizes per category. Optional; see [Metrics](#metrics).                         |
| `audit`         | Status, `failOn`, analyzers, findings, diagnostics, unknown rule ids. Optional.                               |
| `exposure`      | Fingerprint exposure level and its signals. With an audit; see [Fingerprint exposure](#fingerprint-exposure). |
| `budgets`       | Status of every configured budget limit. Optional; see [Budget compliance](#budget-compliance).               |
| `optimization`  | Mode, status, optimizers, changes, files, diagnostics. Optional.                                              |
| `diagnostics`   | Problems found while building the report, e.g. a removed path.                                                |
| `timings`       | Durations and the optional `generatedAt`.                                                                     |

Findings keep the analyzer's finding (`finding`, including its original severity and confidence)
apart from the configured `override`. They are sorted by effective severity (highest first), then
rule id, file, line, and column.

The JSON form is described by `REPORT_SCHEMA` (JSON Schema draft-07), which is tested against
every report shape in Ajv strict mode.

## Metrics

`measureBundleMetrics(build, { brotli })` measures every artifact of the final output except source
maps, with the settings of the budget analyzer (gzip level 9; Brotli quality 11, text mode):

```json
{
  "runtime": { "node": "22.24.0", "zlib": "1.4-02826db", "brotli": "1.1.0", "gzipLevel": 9 },
  "categories": {
    "script": { "artifacts": 1, "raw": 64979, "gzip": 25221 },
    "style": { "artifacts": 1, "raw": 98, "gzip": 106 },
    "html": { "artifacts": 1, "raw": 397, "gzip": 261 },
    "asset": { "artifacts": 0, "raw": 0, "gzip": 0 },
    "other": { "artifacts": 0, "raw": 0, "gzip": 0 }
  },
  "all": { "artifacts": 3, "raw": 65474, "gzip": 25588 }
}
```

- **Categories** are those of [budgets](budgets.md): `script`, `style`, `html`, `asset`, and
  `other`, each artifact in exactly one; `all` counts every measured artifact once. Totals only:
  the metrics contain no path and no content.
- **Raw and gzip sizes are always measured. Brotli is measured only when asked** (`{ brotli: true }`),
  because quality 11 is slow. Then every total has a `brotli` size and `runtime.brotliQuality` is
  set. A Brotli size that was not measured is **absent**, never `0`: the schema has one shape
  without Brotli and one with it, and rejects a mix.
- **`runtime`** records what the compressed sizes depend on: the Node.js, zlib, and Brotli library
  versions, the gzip level, and, when measured, the Brotli quality.
- **`measureReportMetrics`** is the same for a report, except that it returns `undefined` instead of
  throwing when an artifact cannot be read (the error message would name the absolute path). The
  audit of the same build reports that file and is incomplete, so the report then just has no
  `metrics`. Other errors are thrown.

The Vite plugin, the Nuxt module, and the CLI always add metrics. They measure Brotli when
`report.brotli` is `true`, and also when `budgets.compression` is `'brotli'`, since the budgets
already need those sizes. A report from `createReport` without `metrics` stays valid.

**Cost,** measured on 2026-12-28 (Node.js 22.24.0, Apple M2, median of 5 runs, 3 with Brotli),
compared with the audit of the same output:

| Output                  | Size    | Audit  | Metrics (raw, gzip) | Metrics with Brotli |
| ----------------------- | ------- | ------ | ------------------- | ------------------- |
| `vite-spa` fixture      | 0.06 MB | 3 ms   | 2 ms                | 67 ms               |
| `nuxt-generate` fixture | 0.20 MB | 4 ms   | 6 ms                | 246 ms              |
| `vue-standalone-dev`    | 0.59 MB | 9 ms   | 45 ms               | 1,117 ms            |
| 1,000 synthetic scripts | 9.55 MB | 179 ms | 415 ms              | 10,175 ms           |

Gzip costs about 45 ms per MB, Brotli about 1 s per MB.

## Fingerprint exposure

`exposure` says how easily the framework of the build can be recognized from its output, as one of
`none`, `low`, `medium`, or `high`. It is derived from the findings of the audit only: no analyzer,
signature, or measurement is added. Every report with an audit has it.

| Signal (existing finding)                                                       | Level  |
| ------------------------------------------------------------------------------- | ------ |
| Catalog signature (`fingerprint/…` of `FINGERPRINT_CATALOG`), confidence `high` | high   |
| Catalog signature, confidence `medium`                                          | medium |
| Catalog signature, confidence `low`                                             | low    |
| `hardening/source-map-policy`                                                   | high   |
| `hardening/source-map-embedded-source`                                          | high   |
| `hardening/vue-development-build`                                               | high   |
| `hardening/vue-prod-devtools` (the Vue devtools hook in a production build)     | high   |
| `hardening/metadata-license-comment` with a version identifier                  | medium |
| `hardening/metadata-comment`                                                    | low    |

- **The level is the strongest signal.** `signals` lists every signal that counted, strongest first,
  with its rule id, level, number of findings, and, for catalog signatures, whether the application
  needs it at runtime (`runtimeRequired`). `frameworks` is `summarizeFrameworks` of the findings
  (framework, confidence, signatures).
- **The confidence of the analyzer decides, not the configured severity:** a rule raised or lowered
  in `rules` does not change the exposure.
- **A signal that was found always counts,** also when another analyzer did not complete. Without a
  signal, the level is `none` when the framework fingerprint analyzer completed, and `not-assessed`
  when it failed, was skipped, or is not in the registry: then the exposure is unknown, never `none`.

  | Situation                                               | Level                       | `partial` |
  | ------------------------------------------------------- | --------------------------- | --------- |
  | Every signal analyzer completed, no signal              | `none`                      | false     |
  | Signals found, every signal analyzer completed          | strongest signal            | false     |
  | Fingerprint analyzer did not complete, hardening signal | strongest signal            | true      |
  | Fingerprint analyzer did not complete, no signal        | `not-assessed`              | true      |
  | A signal rule turned off                                | strongest signal, or `none` | true      |
  | Another signal analyzer did not complete                | strongest signal, or `none` | true      |

- **`partial`** is `true` when a signal rule is turned off in the configuration (`disabledRules`) or a
  signal analyzer did not complete (`incompleteAnalyzers`): signals may be missing. Rules turned off
  are known only when `createReport` gets the configuration (`config`).
- **`none` never means that the build is safe.** The terminal and HTML reports show a note wherever
  the level is `none`. When the assessment is complete: "No catalogued signal was found. The catalog
  covers documented signatures only, so this does not prove that the framework cannot be
  recognized." When it is partial: "No signal was found among enabled and completed rules. Some
  signals were not assessed because rules were disabled or analyzers did not complete." The JSON
  report says the same with `level` and `partial`.
- Other rules, including custom signatures outside the catalog, `hardening/source-map-present`, and
  `hardening/source-map-local-path`, are not counted.

## Budget compliance

`budgets` lists every configured [budget](budgets.md) limit with its status, when `createReport` gets
the configuration (`config`) and at least one limit is set. It reads the findings of the budget
analyzer and the [metrics](#metrics); nothing is measured again.

| Field         | Content                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `compression` | The budgets' compression: `none` (raw), `gzip`, or `brotli`.                                                                          |
| `status`      | `exceeded` when a limit is, otherwise `not-measured` when a limit is, otherwise `within`.                                             |
| `limits`      | One entry per limit, in the analyzer's order: `scope`, `kind` (`total` or `each`), `limit`, `status`, and `measured` or `violations`. |

- **`within`:** the budget analyzer completed without a finding for the limit. **`exceeded`:** it
  reported one. **`not-measured`:** the analyzer failed, was skipped, is not in the registry, or
  `performance/budget-exceeded` is turned off.
- **`measured`** (`total` limits) is the size in the budgets' compression: from the finding when
  exceeded, otherwise from the metrics, which use the same settings as the analyzer (the tests check
  that both give the same totals). It is absent when the report has no metrics.
- **`violations`** (`each` limits, when exceeded) is the number of artifacts over the limit. A `within`
  `each` limit has no size: the report has no sizes per artifact.

Exposure and budget compliance are informational: the outcome still follows `failOn` only. The
detailed terminal report and the HTML report show both; the text summary of five lines does not.

## Determinism

Everything outside `timings` is identical for identical results on the same runtime, so reports can
be compared between builds. Durations and `generatedAt` are kept in `timings` only, and `generatedAt`
is present only when the caller provides it (ISO 8601 with a time zone, see `GENERATED_AT_PATTERN`).
`formatJsonReport` uses a fixed key order, two-space indentation, and a final newline.

**Compressed sizes depend on the runtime.** Raw sizes are identical everywhere. Gzip sizes depend on
the zlib version, Brotli sizes on the Brotli version: the nine fixtures have 705,048 gzip bytes in
total on Node.js 14 and 16 (zlib 1.2.11) and 706,083 on Node.js 20, 22, and 24 (zlib 1.3 and 1.4).
Compare compressed sizes only between reports with the same `metrics.runtime` zlib or Brotli version
and settings. The golden reports and the CLI compatibility test follow that rule: raw sizes are
always compared, compressed sizes only on the same library version.

## Schema versions

| Version | Since          | Schema             | Type       | Change                                                                                  |
| ------- | -------------- | ------------------ | ---------- | --------------------------------------------------------------------------------------- |
| 2       | Phase 9 STEP 1 | `REPORT_SCHEMA`    | `Report`   | Adds the optional `metrics` section; STEP 4 adds the optional `exposure` and `budgets`. |
| 1       | Phase 2        | `REPORT_SCHEMA_V1` | `ReportV1` | The first version, unchanged.                                                           |

**Migrating from version 1 to version 2:**

- `schemaVersion` is `2`. A consumer that checks `schemaVersion === 1` must accept `2`.
- The new fields are `metrics`, `exposure`, and `budgets`, all optional. Every version 1 field keeps
  its name, place, and meaning.
- Both schemas are strict (`additionalProperties: false`). A version 1 validator therefore rejects
  every version 2 report, also one without `metrics`, because of `schemaVersion`: validate with
  `REPORT_SCHEMA` for version 2 and with `REPORT_SCHEMA_V1` for version 1.
- `REPORT_SCHEMA_V1` and `ReportV1` stay available to read reports written before version 2. The
  tests check that `REPORT_SCHEMA_V1` is identical to the version 1 schema and validates version 1
  reports.

Version 2 may still gain fields during Phase 9, before any release. Each addition keeps the
validation strict and is listed here. Phase 9 STEP 4 added `exposure` and `budgets`.

## Privacy and redaction

Privacy is the default, not an option:

- **No absolute paths.** The build directory is never included. Every path is normalized to a POSIX
  path relative to the build output: `\` becomes `/`, and absolute paths inside the output become
  relative. Paths outside the output, traversals (`../`), drive and UNC paths are removed, and a
  `path-removed` diagnostic says where, without quoting the path.
- **Local directories in free text are masked:** the build directory as `<build>`, the working
  directory as `<cwd>`, and the home directory as `~`, in both `\` and `/` forms. This covers error
  messages such as `ENOENT: open '/Users/me/app/dist/a.js'`.
- **Final redaction.** Every text field (finding messages, snippets, remediation, diagnostics,
  measurement metrics) and every path passes through `redact()` again with the given `secrets`.
  The `RedactedText` type is a compile-time guarantee only, so this runtime pass does not trust
  it.
- **Only the report contract is copied.** Objects are rebuilt field by field, so properties an
  analyzer adds outside the contract never reach the report. Measurements that are not finite
  numbers are removed with an `evidence-removed` diagnostic.
- **Snippets quote deployed artifacts only.** A snippet is kept only when its location is an artifact
  of the build output that is not a source map: a source map can contain the original sources
  (`sourcesContent`). A snippet of a source map, one without a location, or one whose location was
  removed is dropped with an `evidence-removed` diagnostic. The built-in catalog searches scripts and
  HTML only; this applies to custom signatures.
- **Snippets are masked at their edges too.** A snippet is cut out of an artifact around the match,
  so the cut can split a secret or a local directory, which whole-text masking would miss. A part of
  4 or more characters at either edge is masked as well: the start or end of a secret as
  `[REDACTED]`, and the start or end of a directory, when it contains a path separator, by the
  directory's placeholder.
- **The local user name is masked in snippets.** The user name is the last segment of the home
  directory, the one user-specific value the sanitizer knows. In a snippet it is masked as `<user>`
  wherever it is a whole word, with or without a path separator around it, and a part of 4 or more
  characters of it at either edge is masked too. It is not masked inside a longer identifier, and not
  at all when it is shorter than 4 characters or a generic account name such as `root`, `runner`,
  `admin`, or `node`, since masking those would mask ordinary words and code. At an edge, a cut name
  and an ordinary word cannot be told apart, so such a word is masked as well. Other text fields are
  not affected.

## Plain-text summary

`formatTextSummary` prints the audit status, the number of findings per severity, the
optimization status, and the reasons for a failed build. It has no colors, tables, or scores.
Control characters in the values it takes from the report, line feeds included, are written as
`\xHH`, so a value such as a directory name can never add a line, like a second `Result:`. The same
escaping is exported as `printable(text)`; the Vite plugin and the Nuxt module use it for the
reasons of `Build failed: …`.

```
Framework Shield
Audit: failed (fail on: high)
Findings: 2 (critical 0, high 1, medium 0, low 1, informational 0)
Optimization: completed (dry run, 1 file can be optimized, 4 bytes can be saved)
Result: fail
  - The audit found 1 finding at or above "high".
```

## Detailed terminal report

`formatTerminalReport(report, { color })` is the summary followed by everything the report holds,
for reading in a terminal. The Vite plugin, the Nuxt module, and the CLI print it with
`report.terminal: 'detailed'` (CLI: also `--report-terminal detailed`) instead of the summary.

```
Framework Shield
Audit: failed (fail on: medium)
Findings: 8 (critical 0, high 0, medium 1, low 1, informational 6)
Optimization: not run
Result: fail
  - The audit found 1 finding at or above "medium".

Medium (1)
  hardening/source-map-policy  assets/index-D1eu51MO.js
    "assets/index-D1eu51MO.js" references its source map "assets/index-D1eu51MO.js.map" through sourceMappingURL, which sourceMaps: 'hidden' does not allow.

Low (1)
  fingerprint/vue-app-container-attribute
    Signature "vue-app-container-attribute": Vue marks the mount container with an empty data-v-app attribute. Found 1 occurrence in 1 file.
    Severity set by config (was informational).

Informational (6)
  fingerprint/vue-instance-setters-global
    Signature "vue-instance-setters-global": Vue registers a global __VUE_INSTANCE_SETTERS__ array to share the current component instance between copies of Vue. Found 1 occurrence in 1 file.
    Fix: The application needs this signature at runtime. Do not remove it; removing it would break the application. Reported for awareness only.
  …

Bundle without source maps (gzip level 9, Brotli not measured)
  Category  Files      Raw     Gzip
  script        1  65.0 kB  25.3 kB
  style         1     98 B    106 B
  html          1    397 B    262 B
  asset         0      0 B      0 B
  other         0      0 B      0 B
  all           3  65.5 kB  25.6 kB
```

- **The summary comes first, unchanged:** the first lines are exactly `formatTextSummary(report)`.
- **Findings** follow in sections from critical to informational, each in the order of the report
  (rule id, then location). Sections without findings are left out; informational findings are all
  shown. Each finding has its rule id and location (`file`, `file:line`, or `file:line:column`), the
  message, the remediation summary when there is one, and a note when the configuration changed its
  severity.
- **Exposure** and **Budgets** show the [fingerprint exposure](#fingerprint-exposure) and the
  [budget compliance](#budget-compliance), with the note about `none` and a table of limits.
- **Bundle** shows the [metrics](#metrics): the Brotli column only when Brotli was measured, and no
  section when the report has no metrics (for example when an artifact could not be read). Sizes are
  in SI units: bytes below 1000, otherwise kilobytes with one decimal, rounded half up (1450 bytes
  are `1.5 kB`). The exact bytes are in the JSON report.
- **Diagnostics** lists every diagnostic of the report, the audit, each analyzer, and the
  optimization, with its level, code, file, and source.
- **Control characters are escaped.** Every text taken from the report is printed with C0 and C1
  control characters, DEL, tab, and line breaks written as `\xHH`. `createReport` already replaces
  most of them but keeps line feeds, so a file name with a line feed is shown with `\x0A` instead of
  starting a new line, and a report from another source cannot send escape sequences to the
  terminal.
- **Colors are off by default.** With `{ color: true }`, only the severity headings and the result
  (`pass` or `fail`) are colored; removing the escape sequences gives exactly the text without color.
  Core does not decide: the CLI colors only when stdout is a terminal and `NO_COLOR` is not set or
  empty, and ignores `FORCE_COLOR`. The Vite plugin and the Nuxt module never color, since their
  logs often go to files and CI.
- **It only reads the report:** no compression and no file access. The same report always gives the
  same text.

Long lines are not wrapped: terminals wrap them, and a fixed width would cut paths and messages.

## HTML report

`formatHtmlReport(report)` turns a report into one self-contained HTML document, to open in a browser,
keep as a CI artifact, or send to someone. The Vite plugin, the Nuxt module, and the CLI write it with
`report.html` (CLI: also `--report-html <path>`), under the same location rules as the JSON report.

- **Contents:** the result and its reasons; the values of the summary (audit, findings per severity,
  optimization), the schema version, and `generatedAt` when the report has one; every finding by
  severity with its location, pillar, confidence, message, remediation, configuration override, and
  evidence (redacted snippets, measurements, artifact paths); the [bundle metrics](#metrics) with
  the exact bytes as tooltips; and the diagnostics. Informational findings are in a `<details>`
  element that starts open.
- **Deterministic:** durations (`timings`) are left out, so the same report always gives the same
  document, byte for byte.
- **Escaped:** every text of the report is written with control characters as `\xHH`, like the
  terminal report, and then with `& < > " '` as entities, in content and in attribute values alike.
- **No script, nothing loaded, no links.** The document has no JavaScript, loads no font, image, or
  style sheet, and links nowhere: a `docsUrl` of a remediation is shown as text. Its Content Security
  Policy, declared before the style sheet, is
  `default-src 'none'; script-src 'none'; style-src 'sha256-…'; img-src 'none'; base-uri 'none'; form-action 'none'`:
  only its own style sheet is allowed, by hash, so a browser would refuse a script even if one got
  in. `referrer` is `no-referrer` and `robots` is `noindex`.
- **Private, as far as the report is:** it is made from the sanitized report only. Its footer says
  exactly what that guarantees: "No absolute filesystem paths or full source files are embedded.
  Evidence snippets, when present, are redacted." Snippets are short excerpts of deployed artifacts,
  masked as described in [Privacy and redaction](#privacy-and-redaction); only listed secrets are
  masked.
- **Layout:** light and dark color schemes, a readable width, and a print style. Severities are
  labeled with text as well as color. The print style does not change the screen.
- **Printing folded findings depends on the browser.** Informational findings, the only folded part,
  start open, so they are printed unless someone folds them first. A folded `<details>` is printed
  open only in browsers that support `::details-content`: verified in Chrome 159 (a folded report
  printed 5 pages, the same as an open one, against 2 pages without the print rules). Safari and
  Firefox were not tested; in a browser without that support, open the section before printing.
- **It only reads the report:** no compression and no file access. It works on Node.js 14.18.

The golden reports include the HTML report of every fixture and configuration; a structure check in
the tests accepts only the tags and attributes the report writes, balanced, with no raw `<` or `>` in
text.

## Reading and comparing reports

`readReport(text)` reads a JSON report written earlier, of schema version 1 or 2, and
`compareReports(base, head)` compares two of them, for example the build of the main branch with the
build of a pull request. Both are Core functions only: there is no CLI command and no formatter for
the result, which is plain data that can be written as JSON.

```ts
import { readFile } from 'node:fs/promises'
import { compareReports, readReport } from '@framework-shield/core'

const base = readReport(await readFile('reports/main.json', 'utf8'))
const head = readReport(await readFile('reports/pr.json', 'utf8'))
const comparison = compareReports(base.report, head.report)

if (comparison.outcome.change === 'now-failing') process.exitCode = 1
for (const group of comparison.findings.status === 'compared' ? comparison.findings.added : []) {
  console.log(`New: ${group.ruleId} ${group.path ?? ''}`)
}
```

### `readReport`

- **Input is a string;** the caller reads the file, so Core does no file access. A UTF-8 byte order
  mark must be removed first.
- **Strict validation** against `REPORT_SCHEMA` or `REPORT_SCHEMA_V1`, chosen by `schemaVersion`. Core
  has no runtime dependency, so a small validator in Core reads the same schema objects; it supports
  exactly the keywords the schemas use, and the tests check that it agrees with Ajv on every golden
  report, the version 1 fixtures, and broken variants of each, and fail when a schema starts to use
  another keyword.
- **Result:** `{ schemaVersion: 2, report }` or `{ schemaVersion: 1, report }`, frozen deeply.
- **Errors** are a `ReportReadError` with a `code`: `too-large` (over 50 MiB of UTF-8, checked before
  parsing), `invalid-json` (also JSON nested too deeply to parse), `unsupported-version` (not an
  object with `schemaVersion` 1 or 2), or `invalid-report`, with the JSON Pointers of at most five
  invalid values in `paths`, escaped and shortened to 120 characters. A message never contains a value
  of the report.
- **The text is not trusted.** `__proto__`, `constructor`, and any other field outside the schema are
  rejected, so reading a report cannot pollute a prototype, and the validator only goes as deep as the
  schema. The terminal and HTML formatters escape every text, also of a report read from a file.

### `compareReports`

`base` and `head` can be of either schema version. The result is deterministic and frozen; neither
report is changed. What one report does not have is `unavailable`, never a difference, and `notes`
lists what limits the comparison (`different-schema-versions`, `findings-unavailable`,
`metrics-unavailable`, `exposure-unavailable`, `exposure-partial`, `budgets-unavailable`).

| Part       | Comparison                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outcome`  | `failBuild` of both, and `unchanged`, `now-failing`, or `now-passing`.                                                                                                                                                                                                                                                                                                                               |
| `findings` | Grouped by identity: `added` (only head), `removed` (only base), `changed` (another count or another distribution of effective severities), and `unchanged`. Each group has the count and the effective and original severities of each side.                                                                                                                                                        |
| `metrics`  | Head minus base per category and `all`: artifacts and raw sizes always; gzip only with the same zlib version and level, Brotli only when both sides measured it with the same version and quality, otherwise `not-comparable` with the reasons. `unavailable` when a side has no metrics or no Brotli sizes.                                                                                         |
| `exposure` | Both levels, and `increased`, `decreased`, or `unchanged`; `not-comparable` when a side is `not-assessed` or partial. The frameworks and signals added, removed, or changed are listed either way.                                                                                                                                                                                                   |
| `budgets`  | When both reports have `budgets`, per limit, by `scope` and `kind`: `unchanged` or `changed` (another status), `added` or `removed` (one side only), or `not-comparable` (another compression, another limit, or `not-measured`), with both entries and the delta of `measured`. `unavailable` when either report has no `budgets`: the field is optional, so its absence says nothing about limits. |

**The identity of a finding** is its rule id, the path of its location with the content hash
removed, and the line. The column and the message are not part of it: both change whenever minified
code moves. Findings with the same identity are counted, so duplicates are kept. The effective
severity, the one `failOn` uses, decides whether a group changed; the analyzer's severity is kept as
information.

**Content hashes** are recognized conservatively, in the path of a finding's location only (not in
evidence): exactly 8 characters of `A-Z a-z 0-9 _ -` that contain upper and lower case letters, a
digit, `_`, or `-`, right before the extension and after `-` or `.` (`assets/index-D1eu51MO.js` becomes
`assets/index-[hash].js`, `_nuxt/error-404.BeMFOAzT.css` becomes `_nuxt/error-404.[hash].css`), or as
the whole file name in a `_nuxt/` folder (`_nuxt/BZLugN0C.js` becomes `_nuxt/[hash].js`). Names such
as `index-polyfill.js` stay as they are; a hash of 8 lowercase letters is not recognized.

## Writing a report file

`writeReportFile(file, content)` writes a report, such as `formatJsonReport(report)`, to a file:
it creates the parent directories, writes a temporary file in the same directory, and renames it onto
`file`, so the file is either the previous version or the complete new one (on one file system). The
temporary file is removed when writing fails. Failures throw `ReportWriteError` with the error code
(`EACCES`, `ENOSPC`, …) and no path, since file system messages contain absolute paths.

`isPathInside(dir, path)` tells whether a path is a directory or inside it: by path segments, not
string prefixes, and also with symlinks resolved in the existing parts of both paths, so a link into
`dir`, or a path below it that does not exist yet, counts as inside. Relative paths are resolved
against the working directory; Windows paths are compared without regard to case, as Node.js does.

`isSamePath(a, b)` tells whether two paths are the same file, by the same rules: as written, and with
symlinks resolved in the existing parts, so `reports/fs.json` and `reports-alias/fs.json` are the
same file when `reports-alias` links to `reports`, also before the file exists.

All three work on Node.js 14.18. The Vite plugin, the Nuxt module, and the CLI use them to keep the
reports out of the deployed output and to keep the JSON and HTML reports apart.

## Limitations

- **Only listed secrets are masked.** The reporter does not detect secrets. A secret that no
  analyzer detected and nobody passed in `secrets` can still appear in a snippet or message.
  Do not treat a report as free of secrets.
- **Directory masking is literal.** It masks the build, working, and home directories as written.
  Other absolute paths in free text, such as a global package cache, are not detected. Masking
  is case-sensitive, even for Windows paths. A part of a directory at the edge of a snippet is
  masked only when it has 4 or more characters and a path separator; the user name of the home
  directory is masked in snippets as described above.
- **Only known local values are masked.** The guarantee covers the build, working, and home
  directories, the user name of the home directory (not generic or very short ones), and the listed
  secrets. Other names in an artifact, such as an author in a license comment, are not detected.
- **Removing a path loses information,** such as a finding's location. The finding itself is kept.
- **Free text is truncated** to 1000 characters, paths to 500.
