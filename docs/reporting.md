# Reporting

`@framework-shield/core` turns the results of one run into a **report**: an immutable, sanitized
model that every output format reads. Phase 2 provided the model, JSON output, and a minimal
plain-text summary; Phase 9 adds bundle metrics (schema version 2) and a detailed terminal report,
and later an HTML report, fingerprint exposure, budget compliance, and build comparison.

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

| Field           | Content                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------- |
| `schemaVersion` | `2`. Incompatible changes require a new version; see [Schema versions](#schema-versions). |
| `outcome`       | `failBuild` and `reasons`, described above.                                               |
| `build`         | `artifactCount` and `totalSize` of the final output. No directory.                        |
| `metrics`       | Raw, gzip, and optional Brotli sizes per category. Optional; see [Metrics](#metrics).     |
| `audit`         | Status, `failOn`, analyzers, findings, diagnostics, unknown rule ids. Optional.           |
| `optimization`  | Mode, status, optimizers, changes, files, diagnostics. Optional.                          |
| `diagnostics`   | Problems found while building the report, e.g. a removed path.                            |
| `timings`       | Durations and the optional `generatedAt`.                                                 |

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

| Version | Since          | Schema             | Type       | Change                               |
| ------- | -------------- | ------------------ | ---------- | ------------------------------------ |
| 2       | Phase 9 STEP 1 | `REPORT_SCHEMA`    | `Report`   | Adds the optional `metrics` section. |
| 1       | Phase 2        | `REPORT_SCHEMA_V1` | `ReportV1` | The first version, unchanged.        |

**Migrating from version 1 to version 2:**

- `schemaVersion` is `2`. A consumer that checks `schemaVersion === 1` must accept `2`.
- The only new field is `metrics`. Every version 1 field keeps its name, place, and meaning.
- Both schemas are strict (`additionalProperties: false`). A version 1 validator therefore rejects
  every version 2 report, also one without `metrics`, because of `schemaVersion`: validate with
  `REPORT_SCHEMA` for version 2 and with `REPORT_SCHEMA_V1` for version 1.
- `REPORT_SCHEMA_V1` and `ReportV1` stay available to read reports written before version 2. The
  tests check that `REPORT_SCHEMA_V1` is identical to the version 1 schema and validates version 1
  reports.

Version 2 may still gain fields during Phase 9 (fingerprint exposure, budget compliance), before any
release. Each addition keeps the validation strict and is listed here.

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

Both work on Node.js 14.18. The Vite plugin and the Nuxt module use them to keep the JSON report out
of the deployed output.

## Limitations

- **Only listed secrets are masked.** The reporter does not detect secrets. A secret that no
  analyzer detected and nobody passed in `secrets` can still appear in a snippet or message.
  Do not treat a report as free of secrets.
- **Directory masking is literal.** It masks the build, working, and home directories as written.
  Other absolute paths in free text, such as a global package cache, are not detected. Masking
  is case-sensitive, even for Windows paths.
- **Removing a path loses information,** such as a finding's location. The finding itself is kept.
- **Free text is truncated** to 1000 characters, paths to 500.
