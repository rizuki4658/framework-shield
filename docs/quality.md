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
report. No threshold is set: the numbers below are a baseline, and thresholds are reconsidered
after the security regression suite (STEP 3).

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
suite runs the CLI as a child process. No threshold is set yet.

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

None of these conditions is true on the baseline machine.
