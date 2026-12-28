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

## Skipped tests

All 77 skipped tests on this machine are in `tests/fingerprint/source-evidence.test.ts`. They
compare the source evidence of every signature with the upstream repositories and only run with
`pnpm evidence:verify`, which needs network access.

Other tests are skipped only where they cannot run, with the reason in the condition:

| Test                                                                          | Skipped when                               |
| ----------------------------------------------------------------------------- | ------------------------------------------ |
| `unit/core/build-context.test.ts` symbolic links                              | The file system cannot create symlinks.    |
| `unit/core/report-file.test.ts` symlink and permission cases                  | Windows (POSIX semantics), or run as root. |
| `unit/vite/lifecycle.test.ts`, `unit/nuxt/lifecycle.test.ts` permission cases | Run as root (permissions are ignored).     |
| `unit/vite/report.test.ts` symlink cases                                      | Windows.                                   |

None of these conditions is true on the baseline machine.
