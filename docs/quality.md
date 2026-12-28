# Quality assurance

Status of the Phase 8 quality work: what the tests measure, what they do not, and the gaps found.
Each section records results of an actual run; nothing here is a target.

## Coverage baseline (Phase 8 STEP 1)

```bash
pnpm test:coverage
```

Builds the packages, then runs every Vitest project (`unit`, `fingerprint`, `hardening`,
`performance`, `integration`, `examples`) with V8 coverage over `packages/*/src/**/*.ts`. The text
report is printed; `tests/coverage/` (ignored by Git) holds `coverage-summary.json` and an HTML
report. The run fails below the minimum agreed at the end of Phase 8, for all packages together:
**97 % lines, 93 % branches, 98 % functions, 97 % statements** (`coverage.thresholds` in
`tests/vitest.config.ts`). These are quality gates, not targets: they are not lowered, and tests
are not weakened, to make a run pass; a drop is investigated first. The numbers below are the
baseline they were set from.

### What is measured

Only source files that tests load **in the Vitest process**. The unit, fingerprint, hardening, and
performance projects import the TypeScript sources, so they are measured. These are not measured:

- child processes: the CLI bin in `tests/integration`, `tests/examples`, `tests/smoke`, and the
  compatibility runners, and the real Vite and Nuxt builds of the examples;
- the built `dist/` files that `tests/integration` imports through the package `exports`;
- `pnpm test:compat:*` and `tests/smoke/runtime.mjs`, which are not Vitest runs.

A line counted as uncovered here may still run in those tests; the classification below says so.

### Results

Run on 2026-12-28: macOS 14.2 (arm64), Node.js 22.24.0, Vitest 5.1.2 with `@vitest/coverage-v8`
5.1.2. 1205 tests passed, 77 skipped (see [Skipped tests](#skipped-tests)); 56.5 s.

| Package                  | Statements | Branches | Functions | Lines  | Lines covered |
| ------------------------ | ---------- | -------- | --------- | ------ | ------------- |
| `@framework-shield/core` | 97.9 %     | 92.6 %   | 98.6 %    | 98.0 % | 1102 / 1124   |
| `@framework-shield/cli`  | 93.1 %     | 89.3 %   | 92.3 %    | 93.0 % | 200 / 215     |
| `@framework-shield/vite` | 99.2 %     | 97.4 %   | 100 %     | 99.2 % | 129 / 130     |
| `@framework-shield/nuxt` | 98.6 %     | 95.2 %   | 100 %     | 98.5 % | 135 / 137     |
| **All**                  | 97.4 %     | 92.8 %   | 98.3 %    | 97.5 % | 1566 / 1606   |

36 of the 55 source files have every line covered.

### Uncovered lines

Every line the baseline reports as not executed, classified:

- **Measurement:** runs in a child process or a non-Vitest test, so it is tested but not counted.
- **Gap:** a reachable behavior no test exercises.
- **Defensive:** a fallback for a state the callers do not produce today; a test needs a contrived
  input.

| File                                      | Lines      | What                                                                                                                                                  | Kind        |
| ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `cli/src/bin.ts`                          | 4–12       | The process entry point. It runs in every CLI child process (integration, examples, smoke, compatibility), which in-process coverage does not record. | Measurement |
| `cli/src/args.ts`                         | 111        | A second positional argument (`audit a b`) → `unexpectedArgument`.                                                                                    | Gap         |
| `cli/src/config.ts`                       | 47         | `describe()` of an array or a string in a `report` issue.                                                                                             | Gap         |
| `cli/src/config.ts`                       | 98         | A `.json` file that exists but cannot be read (for example `EACCES`).                                                                                 | Gap         |
| `cli/src/config.ts`                       | 122–126    | `report` that is not an object (`reportNotObject`).                                                                                                   | Gap         |
| `cli/src/config.ts`                       | 135        | `report` without `json`.                                                                                                                              | Gap         |
| `cli/src/config.ts`                       | 145–146    | An empty `report.json` (`reportJsonEmpty`).                                                                                                           | Gap         |
| `cli/src/run.ts`                          | 61         | A directory `stat` error other than `ENOENT` (for example `EACCES`), rethrown → exit 3.                                                               | Gap         |
| `cli/src/run.ts`                          | 134        | A thrown value that is not an `Error`.                                                                                                                | Defensive   |
| `core/src/build/context.ts`               | 45         | Two artifacts with the same path in the sort.                                                                                                         | Defensive   |
| `core/src/build/context.ts`               | 79         | An entry that is neither a file nor a directory (FIFO, socket) → `unsupported-entry`.                                                                 | Gap         |
| `core/src/build/context.ts`               | 107        | A root `stat` error other than `ENOENT`, rethrown.                                                                                                    | Gap         |
| `core/src/config/validate.ts`             | 191        | A budget entry whose value is `undefined`.                                                                                                            | Gap         |
| `core/src/fingerprint/analyzer.ts`        | 72         | A custom signature whose `runtimeRequired` is not a boolean.                                                                                          | Gap         |
| `core/src/fingerprint/catalog/summary.ts` | 31         | Two equal rule IDs in the sort.                                                                                                                       | Defensive   |
| `core/src/fingerprint/match.ts`           | 62         | A snippet whose end would split a surrogate pair.                                                                                                     | Gap         |
| `core/src/hardening/source-maps.ts`       | 94         | A source map that is valid JSON but not an object.                                                                                                    | Gap         |
| `core/src/hardening/source-maps.ts`       | 110        | A `data:` source map URL without a comma.                                                                                                             | Gap         |
| `core/src/hardening/source-maps.ts`       | 119        | A `data:` source map URL that cannot be decoded.                                                                                                      | Gap         |
| `core/src/optimization/pipeline.ts`       | 89         | An optimizer that throws something other than an `Error`.                                                                                             | Gap         |
| `core/src/optimization/pipeline.ts`       | 181        | A read error other than invalid UTF-8 while optimizing.                                                                                               | Gap         |
| `core/src/optimization/pipeline.ts`       | 218        | An artifact kind the optimizer does not handle, in the write loop.                                                                                    | Gap         |
| `core/src/optimization/protection.ts`     | 27, 35, 49 | SRI URLs that cannot be parsed or decoded, or are empty.                                                                                              | Gap         |
| `core/src/performance/budgets.ts`         | 37–40      | The tie-break by path of two files with the same size in a budget finding.                                                                            | Gap         |
| `core/src/report/report-file.ts`          | 38         | A report path whose every parent is missing up to the file system root.                                                                               | Defensive   |
| `core/src/report/sanitize.ts`             | 43         | `os.homedir()` throwing.                                                                                                                              | Defensive   |
| `core/src/report/sanitize.ts`             | 54         | A build root, working directory, or home directory that is a file system root.                                                                        | Gap         |
| `nuxt/src/messages.ts`                    | 54         | `formatMessage` with a missing value (tested for Vite and the CLI, not for Nuxt).                                                                     | Gap         |
| `nuxt/src/options.ts`                     | 53         | `report` without `json`.                                                                                                                              | Gap         |
| `vite/src/index.ts`                       | 84         | `closeBundle` without a resolved configuration.                                                                                                       | Defensive   |

Paths are below `packages/`.

### Lowest branch coverage

Branches are the weakest number (92.8 %). Files below 85 %:

| File                             | Branches | Note                                                                        |
| -------------------------------- | -------- | --------------------------------------------------------------------------- |
| `core/src/build/context.ts`      | 65.2 %   | Unsupported entries and `stat` errors (see above).                          |
| `nuxt/src/messages.ts`           | 66.7 %   | `formatMessage` error path.                                                 |
| `core/src/utils/suggest.ts`      | 71.4 %   | Edit-distance branches of the "did you mean" suggestion.                    |
| `vite/src/report-file.ts`        | 75.0 %   | Line 17: a path equal to the root (`.`); line 63: a non-`ReportWriteError`. |
| `core/src/report/report-file.ts` | 80.0 %   | Missing parents up to the root (see above).                                 |
| `cli/src/config.ts`              | 80.7 %   | `report` validation (see above).                                            |
| `cli/src/audit.ts`               | 83.3 %   | Line 71: a report write error that is not a `ReportWriteError` (`UNKNOWN`). |

### Follow-up

The baseline adds no tests. The gaps are grouped by where they are addressed:

**Security regression suite (STEP 3):**

- file system errors and unusual entries (`EACCES`, FIFO, sockets, unreadable files) in Core and the
  CLI;
- malformed source maps (non-object JSON, broken `data:` URLs).

**Follow-up regression tests** (recorded here, not part of STEP 1):

- CLI `report` validation: not an object, missing `json`, and an empty path. The same rules are
  tested in the Vite plugin and the Nuxt module.
- A second positional argument to the CLI (`audit a b`).
- `formatMessage` of the Nuxt module.
- Error paths of the optimization pipeline with a registered custom optimizer. The pipeline has no
  built-in optimizers, so these paths only run with optimizers registered by callers.

**Not measured, not untested:** the CLI bin and the real Vite and Nuxt builds run in child processes,
which coverage of the Vitest process cannot record. They are exercised by `tests/integration`,
`tests/examples`, `tests/smoke`, and `pnpm test:compat:*`.

## Golden reports (Phase 8 STEP 2)

`tests/golden/golden.test.ts` (Vitest project `golden`, part of `pnpm test`) audits each of the 9
fingerprint fixtures with Core's default analyzers under 3 configurations and compares the result
with committed files in `tests/golden/reports/<fixture>/<configuration>.json` and `.txt`:

| Configuration        | Options                    |
| -------------------- | -------------------------- |
| `default`            | Core's defaults            |
| `source-maps-forbid` | `{ sourceMaps: 'forbid' }` |
| `fail-on-medium`     | `{ failOn: 'medium' }`     |

- **JSON:** `formatJsonReport` of the report, with only `timings.analyzers[].durationMs` and
  `timings.optimizers[].durationMs` removed. Everything else, including the analyzer order in
  `timings`, is compared byte for byte.
- **Text:** `formatTextSummary`, unchanged; it contains no timing.
- **Files:** exactly one `.json` and one `.txt` per fixture and configuration (54 files, about
  0.5 MB). A missing or extra file fails the test.
- **Privacy:** no golden file contains the repository path, the home directory, the user name, a
  `sourcesContent` key, or any line of 30 or more characters from the original sources embedded in
  the fixtures' source maps (`.map` files and inline `data:` URLs). The message of the source map
  finding names the `sourcesContent` field; it does not quote its contents.

The same normalized JSON and summary are produced by the built CLI for the 9 fixtures with the
default configuration (checked once by hand while creating the files, on 2026-12-28).

### Updating

```bash
pnpm golden:update
git diff tests/golden/reports
```

`pnpm golden:update` runs the same test file in update mode (detected through
`npm_lifecycle_event`, as `pnpm evidence:verify` does): it rewrites every golden file and removes
stale ones. A normal test run never writes them. Every change must be reviewed in the diff and
explained in the commit; a test failure prints the update command but does not update anything.

### Results

Run on 2026-12-28 with the same environment as the coverage baseline. Findings by severity; every
other severity is 0:

| Fixture                     | `default`        | `source-maps-forbid` | `fail-on-medium`      |
| --------------------------- | ---------------- | -------------------- | --------------------- |
| `nuxt-generate`             | 15 informational | same                 | same, pass            |
| `nuxt-ssr`                  | 9 informational  | same                 | same, pass            |
| `vite-spa`                  | 6 informational  | same                 | same, pass            |
| `vite-spa-prod-devtools`    | 1 medium, 6 inf. | same                 | same, **fail**        |
| `vite-spa-sourcemap`        | 1 medium, 7 inf. | same                 | same, **fail**        |
| `vite-spa-sourcemap-hidden` | 8 informational  | 1 medium, 7 inf.     | 8 informational, pass |
| `vite-spa-sourcemap-inline` | 1 medium, 7 inf. | same                 | same, **fail**        |
| `vue-standalone`            | 8 informational  | same                 | same, pass            |
| `vue-standalone-dev`        | 1 medium, 6 inf. | same                 | same, **fail**        |

Every `default` and `source-maps-forbid` run passes (`failOn: 'critical'`). Only the hidden source
map changes with `sourceMaps: 'forbid'`: an unreferenced map is allowed by the default `'hidden'`
policy and reported as medium under `'forbid'`.

The test was checked against deliberate changes: an edited summary, an edited JSON report, and a
golden file containing a line of embedded source each failed it.

## Security regression suite (Phase 8 STEP 3)

`tests/security/` (Vitest project `security`, part of `pnpm test`) audits hostile build output and
checks that nothing private leaks. Every test uses its own temporary root, removed afterwards, also
when the test fails or made entries unreadable.

**Private values** (`tests/security/hostile.ts`): the temporary root and the home directory (also
without their leading separator), the user name (when it has 4 or more characters), a line of
original source embedded in source maps, and the contents of a file outside the build output. A
failing check prints which kind of value leaked, never the value.

### Hostile inputs (`core.test.ts`)

| Input                                                                       | Expected and actual result                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unreadable file (POSIX, not as root)                                        | Audit `incomplete`, `failBuild: true`; the analyzer messages name `<build>/locked.js`.                                                                                                                                                            |
| Unreadable subdirectory or root (POSIX, not as root)                        | An `error` diagnostic `unreadable-directory` with the relative path (or none for the root); audit `incomplete`, `failBuild: true`, and the reason names the directories (at most 3). Readable files are still audited. Fixed in STEP 3 (issue 1). |
| FIFO (POSIX)                                                                | Skipped with an `unsupported-entry` warning, never opened; the audit passes.                                                                                                                                                                      |
| File names with control characters (POSIX)                                  | Escaped in diagnostic messages; the text summary has no control characters.                                                                                                                                                                       |
| Links out of the output (file and folder), a loop, a dangling link          | Skipped with `symlink-skipped` warnings and never followed; only the real file is an artifact.                                                                                                                                                    |
| Binary and invalid UTF-8 files (`.js`, `.html`, `.png`)                     | Every analyzer completes; the audit passes.                                                                                                                                                                                                       |
| A 50 MB file                                                                | Audited; every analyzer completes.                                                                                                                                                                                                                |
| Source map: invalid JSON, JSON that is not an object                        | Only the source map policy finding; every analyzer completes.                                                                                                                                                                                     |
| `data:` source map URL without a comma, or that cannot be decoded           | Only the source map policy finding; every analyzer completes.                                                                                                                                                                                     |
| A 30 MB source map with embedded sources                                    | Reported by counts; the report stays under 100 kB and quotes no source.                                                                                                                                                                           |
| Source maps (file and inline) with absolute `sources`, `sourceRoot`, `file` | `source-map-local-path` and `source-map-embedded-source` findings by counts only; no path, no source, no `sourcesContent` key.                                                                                                                    |
| `sourceMappingURL` with a `file:` URL                                       | The map is not read; the policy finding calls it an external URL.                                                                                                                                                                                 |
| `sourceMappingURL` to an absolute, `../`, or missing path                   | The map is not read, and the path is not quoted: the policy finding says the map is not in the build output. Fixed in STEP 3 (issue 2).                                                                                                           |
| A missing output root                                                       | `Build output directory not found` before anything is read.                                                                                                                                                                                       |

### Privacy across entry points (`privacy.test.ts`)

One hostile output with every entry above that does not stop the audit (source maps with local
paths and embedded sources, malformed maps, binary and invalid UTF-8 files, a license comment with
the user name and home directory, and where the platform allows symlinks, a FIFO, an unreadable
file, and control characters in names) is audited by:

- **Core:** JSON report and text summary;
- **the Vite plugin** (hooks run like `vite build`): the JSON report, every logger call, and the
  thrown error message;
- **the Nuxt module** (Nitro hooks with a real consola logger): the JSON report, every log line,
  and the thrown error message;
- **the CLI** (the built bin): the JSON report, stdout, and stderr; also for a missing directory,
  invalid `.json` and `.mjs` configuration files given by absolute path, and a report path inside
  the directory (all exit `2`).

None of them leaks a private value. Stack traces are not checked: every Node.js stack trace names
the installed package files.

For an unreadable subdirectory, every entry point reports the audit as incomplete with the same
reason, `1 directory of the build output could not be read: "locked". The audit cannot vouch for the
build.`: the CLI in its summary and report, exit `1`; the Vite plugin and the Nuxt module in the
logged summary and the `Build failed: …` error.

### Issues found and fixed

The first run of the suite found two privacy bugs. They were recorded as expected failures, then
fixed in STEP 3 (approved in review); the tests are now normal tests, and each fails again when its
bug is put back (checked by reverting each part of the fix).

1. **Unreadable directory.** `createBuildContext` rethrew the file system error
   (`EACCES: permission denied, scandir '<absolute path>'`). The Vite plugin passed it to Vite, which
   printed the absolute path; the CLI removed the path but exited `3` as for a bug; the Nuxt module
   named the public directory instead of the subdirectory.

   **Fix:** a directory that cannot be listed (the root or a subdirectory) adds an `error`
   diagnostic `unreadable-directory` with the error code and the relative path, and its contents
   are not audited. `runAudit` marks the audit `incomplete` when the build context has an `error`
   diagnostic, and the `audit-incomplete` reason names the directories (`analyzerIds` stays the
   list of failed required analyzers, empty when none failed). No report schema change. A missing
   root still throws `Build output directory not found`.

2. **Path of a missing source map.** A `sourceMappingURL` to a path not in the output was quoted;
   an absolute path lost its leading `/` and escaped redaction, so
   `/Users/<name>/project/dist/app.js.map` appeared in the report as
   `"Users/<name>/project/dist/app.js.map"`. A `../` path could do the same.

   **Fix:** the policy finding for a path that is not in the output no longer quotes it:
   `"app.js" references a source map that is not in the build output through sourceMappingURL,
which sourceMaps: 'hidden' does not allow. The path is not shown, because it can name the
machine that built the output.` A map that is in the output is still named. The message is the
   only output of this path (the summary shows no finding messages), so every entry point is
   covered.

No golden report changed: no fixture has an unreadable directory or a reference to a missing map.

Smaller observations, not failing any check: the `file` field of a diagnostic keeps control
characters of a file name (escaped by JSON); the messages do not.

### Dependency audit

`pnpm audit` on 2026-12-28 (pnpm 10.30.0, 724 dependencies in the lockfile): 24 advisories, 21 high
and 3 moderate, all in `tar@7.5.24` and `minimatch@10.2.6`, reached only through
`nuxt` → `@nuxt/nitro-server` → `nitropack` in `examples/nuxt`.

The published packages have no such dependency: `@framework-shield/core` has no dependencies, and
`@framework-shield/cli`, `@framework-shield/vite`, and `@framework-shield/nuxt` depend only on Core
(Vite and Nuxt are peer dependencies the project provides). The advisories concern the Nuxt version
used by the example and the tests, not code that Framework Shield ships.

### Coverage after the suite and the fixes

`pnpm test:coverage` at the end of STEP 3 (same environment; 1318 tests passed, 78 skipped):

| Package                  | Statements | Branches | Functions | Lines  | Lines covered |
| ------------------------ | ---------- | -------- | --------- | ------ | ------------- |
| `@framework-shield/core` | 98.2 %     | 93.5 %   | 98.9 %    | 98.3 % | 1127 / 1146   |
| `@framework-shield/cli`  | 93.1 %     | 89.3 %   | 92.3 %    | 93.0 % | 200 / 215     |
| `@framework-shield/vite` | 99.2 %     | 97.4 %   | 100 %     | 99.2 % | 129 / 130     |
| `@framework-shield/nuxt` | 98.6 %     | 94.4 %   | 100 %     | 98.5 % | 135 / 137     |
| **All**                  | 97.7 %     | 93.3 %   | 98.6 %    | 97.7 % | 1591 / 1628   |

Compared with the baseline (97.5 % lines, 92.8 % branches), the suite covers the
`unsupported-entry` diagnostic, the broken `data:` URLs, and the new `unreadable-directory` path.
Still uncovered in these areas: a source map that is JSON but neither an object nor an array
(`source-maps.ts:94`) and a root `stat` error other than `ENOENT` (`context.ts`). The Nuxt branch
figure fell from 95.2 % to 94.4 %: its `publicDirUnreadable` handling now only runs for a missing
public directory, because an unreadable one no longer throws. The CLI numbers are unchanged: the
suite runs the CLI as a child process. The thresholds above were set from these numbers.

## Build comparison (Phase 8 STEP 4)

`tests/examples/build-comparison.test.ts` (Vitest project `examples`, part of `pnpm test`) builds
each example three times in the same temporary directory, with the built adapters of the
workspace: **without** the adapter, **with** it (writing a JSON report to `reports/fs.json`, outside
the output), and **without** it again as a **control**. It compares every file of the output by
relative path and SHA-256.

A file may differ between the builds with and without the adapter only if it also differs between
the two control builds, and only in values that the normalization below explains; the normalization
must also make the two control builds identical. Any other difference fails the test. A deliberate
change (a plugin that emits an extra file, a module hook that appends to `robots.txt`) failed it.

### Results

Run on 2026-12-28 (macOS 14.2 arm64, Node.js 22.24.0):

| Example                      | Command      | Output    | Files | Identical | Differ only in build timestamps |
| ---------------------------- | ------------ | --------- | ----- | --------- | ------------------------------- |
| `examples/vite` (Vite 8.4.4) | `vite build` | `dist`    | 2     | 2         | 0                               |
| `examples/nuxt` (Nuxt 4.7.1) | `nuxi build` | `.output` | 130   | 124       | 6                               |

The Vite output is byte for byte identical, and so are its control builds. For Nuxt, the adapter
leaves the whole `.output` (public and server) unchanged apart from what changes between any two
Nuxt builds.

### Nondeterminism of Nuxt builds

Found by building `examples/nuxt` twice without the module, then removing each cause:

| Cause                                                            | Effect between two builds without the module                                                                                                  | Handling                                                                       |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Build directory name (copies in different folders)               | Server chunks contain comments with the project-relative path (`// .fs-test-…/app/app.vue`), so their hashed file names change                | All builds run in the same directory                                           |
| Random `buildId` (a UUID per build)                              | The id is in `latest.json`, `_payload.json`, the prerendered HTML, `nitro.mjs`, and the file name `builds/meta/<id>.json` (16 files differed) | `buildId: 'build-comparison'` in both configurations                           |
| Time of the build                                                | `nitro.json` `date`, `latest.json` and `builds/meta/*.json` `timestamp`, `prerenderedAt` in `about/_payload.json` and `about/index.html`      | ISO dates and millisecond timestamps within the run's time are replaced        |
| Nitro's public asset manifest in `server/chunks/nitro/nitro.mjs` | Entry order changes between runs; `mtime` is the file time; `etag` changes with the files that contain timestamps                             | Entries sorted; each `etag` and `size` checked against its file, then replaced |

With these, 6 files differ between the builds with and without the module, the same 6 that differ
between the control builds, and they are identical after normalization. The list of these files is
pinned in the test, so a new difference is investigated rather than accepted.

Not covered: `nuxi generate`, the Vite example's SSR build (`--app`), and other Vite or Nuxt
versions.

## Performance benchmarks (Phase 8 STEP 5)

```bash
pnpm benchmark                     # build, then print a Markdown table
pnpm benchmark -- --json <path>    # also write the results as JSON
```

`tests/benchmark/benchmark.mjs` audits each case 5 times with Core's default analyzers and
configuration, each time in a new process (`tests/benchmark/audit-once.mjs`), and reports the
median time of the scan (`createBuildContext`), the audit (`runAudit`), and the report
(`createReport`, `formatJsonReport`, `formatTextSummary`), and the median peak resident set size of
the process. Peak RSS includes Node.js itself (see `synthetic-empty`). The synthetic outputs are
generated from a fixed seed in a temporary folder, which is removed afterwards. The benchmark prints
the 1-minute load average before and after, and warns when it is above half of the logical cores.

**Informational only.** Nothing here passes or fails, no test or CI job depends on it, and the
numbers are only comparable on the same machine under the same load.

### Results

Run on 2026-12-28: Node.js 22.24.0, macOS 14.2 (Darwin 23.2.0) arm64, Apple M2 (8 logical cores),
8 GiB memory; load average 4.0 before and 3.8 after.

| Case                        |  Files |      Size | Scan ms | Audit ms | Report ms | Total ms (min–max) | Peak RSS |
| --------------------------- | -----: | --------: | ------: | -------: | --------: | -----------------: | -------: |
| `nuxt-generate`             |     17 | 203.9 KiB |     1.4 |      6.1 |       1.3 |      8.9 (8.2–9.7) |   50 MiB |
| `nuxt-ssr`                  |     11 | 196.8 KiB |     1.2 |      5.1 |       1.1 |     7.4 (7.3–12.7) |   50 MiB |
| `vite-spa`                  |      3 |  63.9 KiB |     0.7 |      3.4 |       1.0 |     5.2 (4.7–10.0) |   49 MiB |
| `vite-spa-prod-devtools`    |      3 |  65.4 KiB |     0.7 |      3.5 |       1.0 |      5.1 (5.1–5.2) |   48 MiB |
| `vite-spa-sourcemap`        |      4 | 639.6 KiB |     0.7 |      5.8 |       1.0 |      7.6 (7.0–8.5) |   51 MiB |
| `vite-spa-sourcemap-hidden` |      4 | 639.6 KiB |     0.8 |      5.3 |       1.0 |      7.1 (6.6–7.3) |   51 MiB |
| `vite-spa-sourcemap-inline` |      3 | 831.5 KiB |     0.6 |     11.5 |       1.1 |   13.2 (13.0–16.9) |   60 MiB |
| `vue-standalone`            |      3 | 171.9 KiB |     0.6 |      4.4 |       1.1 |      6.3 (5.8–6.5) |   49 MiB |
| `vue-standalone-dev`        |      3 | 601.8 KiB |     0.6 |     10.0 |       1.0 |   11.6 (11.3–13.7) |   53 MiB |
| `synthetic-empty`           |      1 |   0.1 KiB |     0.4 |      1.8 |       0.4 |      2.7 (2.6–2.9) |   48 MiB |
| `synthetic-1k-files`        |  1,001 |   9.6 MiB |    22.2 |      118 |       0.4 |      142 (135–159) |   61 MiB |
| `synthetic-10k-files`       | 10,001 |   9.5 MiB |     180 |      949 |       0.4 |   1128 (1051–1492) |   64 MiB |
| `synthetic-50mb-file`       |      2 |  50.0 MiB |     0.7 |      164 |       0.5 |      165 (136–254) |  459 MiB |

`synthetic-1k-files` is 1,000 scripts of about 10 KB; `synthetic-10k-files` is 9,000 scripts and
1,000 styles of about 1 KB; `synthetic-50mb-file` is one 50 MB script. Each also has an
`index.html`.

### Observations

- Every fixture is audited in under 15 ms, after a Node.js start that is not measured.
- Time grows with the number of files more than with their size: 10,000 files of 1 KB take about
  8 times as long as 1,000 files of 10 KB, for the same total size; the scan alone (listing and
  `stat`) takes 180 ms.
- Memory stays near the Node.js baseline (48 MiB) for many small files, but grows with the
  **largest file**: one 50 MB script raises the peak to about 460 MiB, about 9 times its size. The
  analyzers run concurrently and each reads the file as a string. This is recorded, not changed:
  Phase 8 makes no product changes for it.
- An earlier run on the same machine while unrelated processes kept the load average above 40 took
  up to 8 times as long (10,000 files: median 8.6 s, range 1.7–11.6 s). It was discarded; the load
  average is now part of the output for that reason.

## Continuous integration (Phase 8 STEP 6)

Two GitHub Actions workflows. **Status: every job of both workflows passed on GitHub-hosted runners
on 2026-12-28, at commit `1d396ec`** (see [Results on GitHub Actions](#results-on-github-actions)).

### `.github/workflows/ci.yml` (every push to `main` and every pull request)

| Job             | Runner           | Node.js                                 | Runs                                                                                                                                                    |
| --------------- | ---------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`        | `ubuntu-latest`  | `.nvmrc` (22), then 14.18.0 and 20.19.0 | install, build, typecheck, lint, format check; the runtime smoke test on Node.js 14.18.0 and 20.19.0; the Vite example build with the plugin on 20.19.0 |
| `test` (matrix) | `ubuntu-latest`  | 22, 24 (latest of each line)            | the whole Vitest suite (`pnpm test` without the build step)                                                                                             |
| `windows`       | `windows-latest` | `.nvmrc` (22)                           | `pnpm --filter @framework-shield/tests run test:core-cli`: the Core and CLI subset                                                                      |

- **Install and build always use the development Node.js** (`.nvmrc`), because the workspace
  requires Node.js `^22.22.3 || >=24.15.0`. The `test` job then switches Node.js and runs Vitest
  directly with it.
- **Runtime compatibility and test tooling compatibility are separate.**
  - _Runtime of the published packages:_ Core and the CLI support Node.js `>=14.18.0`, the Vite and
    Nuxt adapters `^20.19.0 || >=22.12.0`. The `checks` job runs the built packages on the lowest
    versions: the runtime smoke test (18 checks of Core and the CLI) on 14.18.0 and 20.19.0, and on
    20.19.0 also a `vite build` of `examples/vite` with the plugin, after checking that the plugin
    resolves to the workspace build (`packages/vite/dist/index.js`, `workspace:*` in the lockfile).
    The Nuxt module on Node.js 20 is covered by `compat.yml` (Nuxt 3.15.4 and 3.21.11 on 20.19.1);
    the example uses Nuxt 4.7.1, which needs Node.js 22.22 or later.
  - _Test tooling:_ the workspace requires Node.js `^22.22.3 || >=24.15.0`, and Vitest 5.1.2 lists
    `^22.12.0 || ^24.0.0 || >=26.0.0`. The whole Vitest suite therefore runs on 22 and 24 only. On
    Node.js 20 (20.20.2, in a local `act` run on 2026-12-28) Vitest's reporter failed with
    `TypeError: Map.groupBy is not a function` as soon as a test failed (`Map.groupBy` exists from
    Node.js 21), so no summary was printed: running the suite there tested the tooling, not
    Framework Shield. The suite had passed on 20.19.1 only because no test failed.
- **The runtime is checked from inside the tests.** `tests/unit/runtime.test.ts` prints
  `process.version` of the Vitest worker and fails unless its major version equals
  `FS_EXPECTED_NODE_MAJOR`, which the `test` job sets to the matrix version. A dedicated step runs it
  with `--silent=false` so the version is in the log; it also runs in the whole suite. Without the
  variable (local runs) it only prints the version.
- **The Windows subset** (`test:core-cli`, 27 files, 750 tests locally on macOS) is
  `tests/unit/core`, `tests/unit/cli`, the golden reports, `tests/security/core.test.ts`, and
  `tests/examples/cli.test.ts` (the built CLI bin on the documented commands). No Vite or Nuxt test
  is part of it. Tests that rely on POSIX file modes, permissions, FIFOs, or symbolic links are
  skipped on Windows with the reason in their names or conditions (see [Skipped tests](#skipped-tests)).
- **Line endings:** `.gitattributes` keeps every text file LF in checkouts (`* text=auto eol=lf`):
  the tests read Markdown with `\n` (documentation markers, Troubleshooting blocks), and a Windows
  checkout would otherwise convert them to CRLF. The fingerprint fixtures and the golden reports are
  `-text`, kept byte for byte. All tracked files were already LF in the index, so the attribute
  changes no committed content.

### `.github/workflows/compat.yml` (weekly on Monday at 03:00 UTC, and on demand)

One job per runner: `pnpm test:compat:vite`, `test:compat:nuxt`, and `test:compat:cli`, on
`ubuntu-latest`. The runners need exact Node.js versions (`NODE_x_y_z`): 20.19.1 and 22.24.0 for
Vite; 20.18.3 (whose rejection the Nuxt runner checks), 20.19.1, 22.24.0, and 24.24.0 for Nuxt;
14.18.0, 16.20.2, 20.19.1, 22.24.0, and 24.24.0 for the CLI.

Each Linux x64 archive is downloaded from `https://nodejs.org/dist/` (`curl --proto '=https'`), its
line in the release's `SHASUMS256.txt` is checked with `sha256sum -c` (a mismatch or a missing line
stops the job, under `set -euo pipefail`), and only then extracted; the archive is removed afterwards.
The versions reach the shell through an environment variable and must match `x.y.z`.

### Results on GitHub Actions

All at commit `1d396ec` on `main`.

**CI #2** ([run 52260430920](https://github.com/rizuki4658/framework-shield/actions/runs/52260430920),
`push`, 2026-12-28 08:51–08:53 UTC):

| Job                                                               | Runner           | Duration | Result     |
| ----------------------------------------------------------------- | ---------------- | -------- | ---------- |
| Build, typecheck, lint, format, Node.js 14 and 20 runtime (Linux) | `ubuntu-latest`  | 54 s     | ✅ success |
| Tests on Node.js 22 (Linux)                                       | `ubuntu-latest`  | 102 s    | ✅ success |
| Tests on Node.js 24 (Linux)                                       | `ubuntu-latest`  | 101 s    | ✅ success |
| Core and CLI tests (Windows)                                      | `windows-latest` | 71 s     | ✅ success |

**Compatibility #1**
([run 52261634325](https://github.com/rizuki4658/framework-shield/actions/runs/52261634325),
`workflow_dispatch`, 2026-12-28 09:00–09:08 UTC):

| Job                | Node.js                                     | Duration | Result     |
| ------------------ | ------------------------------------------- | -------- | ---------- |
| `test:compat:vite` | 20.19.1, 22.24.0                            | 67 s     | ✅ success |
| `test:compat:cli`  | 14.18.0, 16.20.2, 20.19.1, 22.24.0, 24.24.0 | 70 s     | ✅ success |
| `test:compat:nuxt` | 20.18.3, 20.19.1, 22.24.0, 24.24.0          | 473 s    | ✅ success |

The exact 22.x and 24.x patch versions of `ci.yml` are in the job logs; the runtime step of the
`test` job fails unless the major version of the test process is the matrix version.

**Windows failure on the first run, and its fix.** CI #1
([run 52256940583](https://github.com/rizuki4658/framework-shield/actions/runs/52256940583), commit
`fe2a958`) passed on Linux but failed on Windows in
`tests/security/core.test.ts > does not quote an absolute path that is not in the build output`: the
finding called `sourceMappingURL=D:\a\…\secret.js.map` "an external URL" instead of a map that is not
in the build output. The source map analyzer read the drive letter `D:` as a URL scheme. The path was
not quoted either way, so nothing leaked, but the classification was wrong on every platform (an
output built on Windows and audited on Linux too). Commit `1d396ec` treats Windows drive paths
(`C:\…`, `C:/…`) and network paths (`\\server\…`) as file references, and adds unit tests for them, so
Linux runs cover the case as well. No assertion was changed.

### Security

- `permissions: contents: read` for both workflows; no job needs a secret or write access, so pull
  requests from forks run the same jobs. There is no `pull_request_target`.
- `actions/checkout` runs with `persist-credentials: false`: the token is not left in the
  checkout's Git configuration.
- **Actions are pinned to full commit SHAs**, with the release in a comment:
  `actions/checkout` v7.0.1 (`3d3c42e5…`), `actions/setup-node` v7.2.0 (`8fccf151…`),
  `pnpm/action-setup` v6.1.1 (`73e46992…`, the commit of the annotated tag). Each SHA was read with
  `git ls-remote` from the action's repository on 2026-12-28 and confirmed as a commit there; the
  versions are those of the first draft. A tag can be moved; a commit SHA cannot.
- Every job has a `timeout-minutes`.

**Backlog:** verifying the GPG signature of `SHASUMS256.txt` (`SHASUMS256.txt.sig`) with the Node.js
release keys. It would also need a trusted source for the keys, and GnuPG is not available on the
machine where the workflows were written, so it could not be tested; it is not part of STEP 6.

### Checked locally

- **actionlint 1.7.12** (official release binary, checksum verified): 0 errors in both workflows,
  also for the first committed version. Its shellcheck and pyflakes integrations were not active
  (neither tool is installed), so the shell script of `compat.yml` was checked by hand instead.
- Prettier parses both files.
- The runtime test: on Node.js 20.19.1 the dedicated step printed `Tests run on Node.js v20.19.1`;
  with `FS_EXPECTED_NODE_MAJOR=22` on Node.js 20 it fails (exit 1).
- The Node.js 20.19.0 steps of `checks`: the workspace-build check printed
  `…/packages/vite/dist/index.js`, and the Vite example build printed the summary with
  `Result: pass` (checked with Node.js 22 locally; see the `act` run for 20.19.0).
- `test:core-cli` on macOS, and the checksum filter with a matching and a tampered file.
- The `checks` and `test` jobs with [`act`](https://github.com/nektos/act) 0.2.99 in arm64 containers
  (Docker Desktop, Apple M2), before the GitHub runs: as root, the user name checks and two `chmod`
  tests of the disk writer failed; both now skip as root.

The GitHub runs above superseded these local checks for Linux and Windows.

## Skipped tests

All 77 skipped tests of the coverage baseline are in `tests/fingerprint/source-evidence.test.ts`.
They compare the source evidence of every signature with the upstream repositories and only run with
`pnpm evidence:verify`, which needs network access. Since STEP 2, one more test is skipped in a
normal run: the update test of `tests/golden/golden.test.ts`, which only runs with
`pnpm golden:update`.

Other tests are skipped only where they cannot run, with the reason in the condition:

| Test                                                                          | Skipped when                               |
| ----------------------------------------------------------------------------- | ------------------------------------------ |
| `unit/core/build-context.test.ts` symbolic links                              | The file system cannot create symlinks.    |
| `unit/core/report-file.test.ts` symlink and permission cases                  | Windows (POSIX semantics), or run as root. |
| `unit/vite/lifecycle.test.ts`, `unit/nuxt/lifecycle.test.ts` permission cases | Run as root (permissions are ignored).     |
| `unit/vite/report.test.ts` symlink cases                                      | Windows.                                   |
| `security/*` unreadable entries                                               | Windows, or run as root.                   |
| `security/*` FIFO and control characters in names                             | Windows.                                   |
| `security/core.test.ts` symbolic links                                        | The file system cannot create symlinks.    |
| `unit/core/disk-writer.test.ts` file mode, permission, and symlink cases      | Windows.                                   |

None of these conditions is true on the baseline machine.
