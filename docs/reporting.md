# Reporting

`@framework-shield/core` turns the results of one run into a **report**: an immutable, sanitized
model that every output format reads. Phase 2 provides the model, JSON output, and a minimal
plain-text summary. Full terminal and HTML reports, scores, and build comparison follow in Phase 9.

```ts
import { createReport, formatJsonReport, formatTextSummary } from '@framework-shield/core'

const report = createReport({
  build, // the final build context, after optimizations were applied
  audit, // optional AuditResult
  optimization, // optional OptimizationResult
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

| Field           | Content                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `schemaVersion` | `1`. Incompatible changes require a new version.                                |
| `outcome`       | `failBuild` and `reasons`, described above.                                     |
| `build`         | `artifactCount` and `totalSize` of the final output. No directory.              |
| `audit`         | Status, `failOn`, analyzers, findings, diagnostics, unknown rule ids. Optional. |
| `optimization`  | Mode, status, optimizers, changes, files, diagnostics. Optional.                |
| `diagnostics`   | Problems found while building the report, e.g. a removed path.                  |
| `timings`       | Durations and the optional `generatedAt`.                                       |

Findings keep the analyzer's finding (`finding`, including its original severity and confidence)
apart from the configured `override`. They are sorted by effective severity (highest first), then
rule id, file, line, and column.

The JSON form is described by `REPORT_SCHEMA` (JSON Schema draft-07), which is tested against
every report shape in Ajv strict mode.

## Determinism

Everything outside `timings` is identical for identical results, so reports can be compared
between builds. Durations and `generatedAt` are kept in `timings` only, and `generatedAt` is
present only when the caller provides it (ISO 8601 with a time zone, see `GENERATED_AT_PATTERN`).
`formatJsonReport` uses a fixed key order, two-space indentation, and a final newline.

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

```
Framework Shield
Audit: failed (fail on: high)
Findings: 2 (critical 0, high 1, medium 0, low 1, informational 0)
Optimization: completed (dry run, 1 file can be optimized, 4 bytes can be saved)
Result: fail
  - The audit found 1 finding at or above "high".
```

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
