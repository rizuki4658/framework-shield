# Vite plugin

`@framework-shield/vite` audits the client output of `vite build`: source map policy, development
builds of Vue, performance budgets, metadata comments, and framework fingerprints. It never changes
the build output. It is tested with Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 on Node.js 20.19.1 and
22.24.0 ([Compatibility](#compatibility)).

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

Every configuration on this page is built with the real Vite CLI by the tests (`pnpm test`); the
three in [`examples/vite`](../examples/vite) are those files, unchanged.

## Installation and quick start

```bash
pnpm add -D @framework-shield/vite
```

Add the plugin to the Vite configuration:

<!-- example-file: vite.config.mjs -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [frameworkShield()],
})
```

`vite build` then prints a summary after the output is written:

```text
Framework Shield
Audit: passed (fail on: critical)
Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)
Optimization: not run
Result: pass
```

The plugin only runs for `vite build`; the development server is unaffected. Requirements: Node.js
`^20.19.0 || >=22.12.0` and Vite 5, 6, 7, or 8. Older projects can audit their build output with
the CLI.

## Configuration reference

`frameworkShield(options)` takes the Framework Shield configuration plus `report`:

| Option            | Default      | Description                                                                                                                                                        |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audit`           | `true`       | Run the audit. `false` skips it.                                                                                                                                   |
| `sourceMaps`      | `'hidden'`   | Source map policy: `'hidden'`, `'forbid'`, or `'allow'` ([source-maps.md](source-maps.md)).                                                                        |
| `failOn`          | `'critical'` | Lowest severity that fails the build, or `'never'`.                                                                                                                |
| `rules`           | `{}`         | Rule id to `'off'` or a severity.                                                                                                                                  |
| `budgets`         | `{}`         | Size limits in bytes per category ([budgets.md](budgets.md)).                                                                                                      |
| `optimize`        | `false`      | Has no effect in the plugin: there is no built-in optimizer ([optimization.md](optimization.md)). It warns.                                                        |
| `report.json`     | not set      | Path of the JSON report, relative to the Vite root. Adapter only ([JSON report](#json-report)).                                                                    |
| `report.brotli`   | `false`      | Also measure Brotli sizes in the report metrics (slow). Always on when `budgets.compression` is `'brotli'`.                                                        |
| `report.terminal` | `'summary'`  | `'detailed'` prints every finding, the bundle sizes, and diagnostics after the summary ([detailed report](reporting.md#detailed-terminal-report)). Never in color. |
| `report.html`     | not set      | Path of the HTML report, relative to the Vite root ([HTML report](#html-report)).                                                                                  |

The Core options are described in [configuration.md](configuration.md). `report` is read by the
plugin only: it is removed before Core validates the rest, and is not part of the configuration or
of the report.

Problems are reported when `vite.config` is loaded, before the build starts, as one
`ConfigValidationError` that lists every problem: Core's first, then `report`'s.

### Analyzers

Every audit runs Core's default analyzers (`createDefaultAnalyzerRegistry()`), each with its default
`required`. A required analyzer that fails
(for example, cannot read an artifact) makes the audit incomplete, which fails the build. The plugin
has no option to change `required`.

| Analyzer                                                                     | `required` |
| ---------------------------------------------------------------------------- | ---------- |
| Framework fingerprints ([fingerprint.md](fingerprint.md))                    | `false`    |
| Source maps ([source-maps.md](source-maps.md))                               | `true`     |
| Development artifacts ([development-artifacts.md](development-artifacts.md)) | `true`     |
| Budgets ([budgets.md](budgets.md))                                           | `true`     |
| Metadata comments ([metadata.md](metadata.md))                               | `false`    |

Turning a rule `off` in `rules` drops its findings. It does not disable its analyzer or change
whether the analyzer is required.

## Recipes

### Basic integration

The [quick start](#installation-and-quick-start) configuration: every finding is reported, and only
`critical` findings fail the build.

### CI gating with a JSON report

<!-- example-file: vite.config.ci.mjs -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Fails the build on medium or more severe findings, such as a source map left
// in the output, and writes the report for the CI job to keep.
export default defineConfig({
  plugins: [
    frameworkShield({
      sourceMaps: 'forbid',
      failOn: 'medium',
      report: { json: 'reports/framework-shield.json' },
    }),
  ],
})
```

<!-- example-run: exit=0 -->

```bash
vite build --config vite.config.ci.mjs
```

The build exits with code 1 when the audit fails, for example with `--sourcemap`, and the report is
written before that, so the CI job can keep it as an artifact either way. Keep the report outside of
the deployed output: paths inside `build.outDir` or `publicDir` are rejected.

### Source map policies

`forbid` is shown in the [CI recipe](#ci-gating-with-a-json-report). For an error monitoring service,
`hidden` lets Vite write source maps that the bundle does not reference:

<!-- example-build: exit=0 -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Source maps for an error monitoring service: written, but not referenced by
// the bundle. Upload them, then remove them from the deployed output.
export default defineConfig({
  build: { sourcemap: 'hidden' },
  plugins: [frameworkShield({ sourceMaps: 'hidden', failOn: 'medium' })],
})
```

`hidden` is not a protection on its own: deployed `.map` files can still be downloaded by anyone who
guesses their URL. To deploy source maps on purpose, use `allow`; they are still reported, as
informational findings:

<!-- example-build: exit=0 -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Source maps deployed on purpose. Their presence is still reported.
export default defineConfig({
  build: { sourcemap: true },
  plugins: [frameworkShield({ sourceMaps: 'allow', failOn: 'medium' })],
})
```

### Performance budgets

<!-- example-file: vite.config.budget.mjs -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Fails the build when the gzip size of the scripts or of the whole output is
// over budget. Budget findings are medium, so failOn must be medium or lower.
export default defineConfig({
  plugins: [
    frameworkShield({
      failOn: 'medium',
      budgets: {
        compression: 'gzip',
        script: { total: 10_000 },
        all: { total: 20_000 },
      },
    }),
  ],
})
```

Sizes are measured on the build output, not on what a server sends. Source maps are never counted.

### SSR builds and `--app`

Only the client output is audited. A server build is skipped with a log line, with the same plugin
configuration:

<!-- example-run: exit=0 -->

```bash
vite build
vite build --ssr src/server.js --outDir dist-server
```

With Vite 6 to 8, `vite build --app` builds every environment; the client environment is audited and
the server environment skipped:

<!-- example-build: args=build --app; exit=0 -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Vite 6 to 8: `vite build --app` builds both environments. The client output
// is audited, the server environment is skipped.
export default defineConfig({
  builder: {},
  environments: {
    client: {},
    ssr: { build: { outDir: 'dist-server', rollupOptions: { input: 'src/server.js' } } },
  },
  plugins: [frameworkShield()],
})
```

### Watching rebuilds

```bash
vite build --watch
```

Every rebuild is audited. A failure is printed as an error, and the watcher keeps running (see
[Watch mode](#watch-mode)). Gate deployments with a normal `vite build`, which exits with code 1.

### Turning rules off or changing their severity

<!-- example-build: exit=0 -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    frameworkShield({
      failOn: 'high',
      rules: {
        // Not reported. The metadata analyzer still runs.
        'hardening/metadata-comment': 'off',
        // A source map policy violation now fails the build with failOn: 'high'.
        'hardening/source-map-policy': 'high',
      },
    }),
  ],
})
```

## Behavior

After Vite has written the output, the plugin audits it in `closeBundle`.

### What is audited

The plugin scans `build.outDir`, resolved against `root`, of the build environment (Vite 6 to 8) or
of the resolved configuration (Vite 5). The audit is skipped, with a log line, and no analyzer runs
and no report is created, when:

| Skip reason          | How it is detected                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The build failed     | `closeBundle` received an error. The original error is kept.                                                     |
| A server build       | Vite 6 to 8: the environment's `consumer` is not `client` (unknown values included). Vite 5: `build.ssr` is set. |
| `build.write: false` | No output was written to disk.                                                                                   |
| `audit: false`       | The audit is disabled in the options.                                                                            |

Not throwing after a build error matters: on Vite 8, an error thrown in `closeBundle` replaces the
original build error in the output.

With `build.emptyOutDir: false`, files left by earlier builds are still in `outDir` and are audited
too. The plugin does not delete, ignore, or classify files as stale.

### When the build fails

The plugin prints the text summary, writes the JSON report when requested, and then throws
`[framework-shield] Build failed: <reasons>` when:

- `report.outcome.failBuild` of the report is `true`: a finding at or above `failOn`, or a required
  analyzer that failed. The reasons are the report's. The plugin has no failure logic of its own.
- A requested JSON or HTML report could not be written. These reasons come after the report's.

`vite build` then exits with code 1. Vite prints the stack trace of the error, as for every plugin
error; the stack trace contains absolute paths, the messages of the plugin do not.

### Watch mode

With `vite build --watch` (`this.meta.watchMode` is `true`), a failure is printed through Vite's
`logger.error` instead of thrown. The watcher keeps running and audits every rebuild. The JSON report
is written first and keeps `outcome.failBuild: true`: the audit does not pass, the watcher survives
it. A JSON report that cannot be written is printed as an error too.

This replaced the earlier decision (Phase 5 STEP 2) to fail the same way in every mode. Real watch
builds on Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 showed that an error thrown in `closeBundle`, or
reported with `this.error()`, ends the watch process with an uncaught exception, and that Vite 8 then
shows `plugin threw an error` without the message. A build error in the application does not end the
watcher, and a watched build has no exit code to fail. Anything that watches only the exit code does
not see a failure in watch mode.

### JSON report

`report: { json: 'reports/framework-shield.json' }` writes the report, `formatJsonReport` of
[report schema v2](reporting.md), to that path, resolved against the Vite root. It is opt-in.

| Rule                | Behavior                                                                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation          | When `frameworkShield()` is called: `report` must be a plain object with only `json`, `brotli`, `terminal`, and `html`, `json` and `html` non-empty strings, `brotli` a boolean, and `terminal` `'summary'` or `'detailed'`.           |
| Metrics             | Raw and gzip sizes per category of the audited output; Brotli sizes too with `report.brotli: true` or `budgets.compression: 'brotli'` ([metrics](reporting.md#metrics)). Not measured when an artifact cannot be read.                 |
| Forbidden locations | Inside `build.outDir` or `publicDir` (copied into `outDir`): both are deployed. Checked in `configResolved`, before the build, and again in `closeBundle` with the build environment's configuration.                                  |
| Path checks         | By path segments, not string prefixes: `dist-report/` is allowed next to `dist/`. Symlinks in the existing parent directories are resolved, so a link into `outDir` is rejected too. The report file itself is replaced, not followed. |
| Writing             | The parent directories are created. The report is written to a temporary file in the same directory and renamed, so the file is either the previous report or the complete new one. The temporary file is removed when writing fails.  |
| Order               | After the text summary and before the build fails, so a failed build still leaves its report.                                                                                                                                          |
| Write failure       | Fails the build, naming the path relative to the root and the error code (`EACCES`, `ENOSPC`, …). It is an adapter failure: `report.outcome` is not changed.                                                                           |
| Skipped builds      | Nothing is written or deleted; the skip message says the report was not updated, so a previous report stays.                                                                                                                           |
| Messages            | Paths are shown relative to the Vite root, never absolute.                                                                                                                                                                             |

Several client environments in one build write the same `report.json`: the last one to finish
replaces the others. Reports are not merged or named per environment. Only one file is written
atomically; nothing is atomic across several files.

### HTML report

`report: { html: 'reports/framework-shield.html' }` writes `formatHtmlReport`, a self-contained page
for a browser or a CI artifact ([HTML report](reporting.md#html-report)), to that path, resolved
against the Vite root. It is opt-in and works with or without `report.json`.

| Rule      | Behavior                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Locations | The same as `report.json`: never inside `build.outDir` or `publicDir`, checked before the build and again before writing.                              |
| Same file | `report.json` and `report.html` must be different files; the same file, also through a symlink, is rejected before the build and again before writing. |
| Order     | After the summary and the JSON report, before the build fails.                                                                                         |
| Writing   | Atomic, like the JSON report. A write failure fails the build with `The HTML report could not be written to "{path}" ({code}).`                        |
| Skipped   | Nothing is written or deleted; the skip message ends with `The HTML report was not updated.`                                                           |

### Detailed terminal report

`report: { terminal: 'detailed' }` logs `formatTerminalReport` instead of the text summary: the same
summary first, then every finding by severity, the bundle sizes, and the diagnostics
([detailed terminal report](reporting.md#detailed-terminal-report)). It is one `info` message
through Vite's logger, without color, since build logs often go to files and CI. It does not need
`report.json`, and changes nothing else: the JSON report and the build result are the same.

## Troubleshooting

Every message the plugin shows, exactly as it appears. `{name}` stands for a value: a version, a path
relative to the Vite root, an error code, or the reasons of the report.

### Unsupported Node.js version

```text
The Framework Shield Vite plugin requires Node.js ^20.19.0 || >=22.12.0, but this is Node.js {version}. Use the Framework Shield CLI to audit the build output instead.
```

Thrown when `vite.config` is loaded. Upgrade Node.js to a supported version, or audit the output
with the CLI.

### Unsupported Vite version

```text
The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but this is Vite {version}. Use the Framework Shield CLI to audit the build output instead.
```

```text
The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but this is Vite {version}. Vite {major} has not been tested with the plugin yet. Use the Framework Shield CLI to audit the build output instead.
```

```text
The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but the Vite version "{version}" could not be read. Use the Framework Shield CLI to audit the build output instead.
```

The plugin reads the version of the Vite that it resolves, which must be the project's. Vite 4 and
older are not supported; newer majors are rejected until they are tested. Use a supported Vite or
the CLI. The last message means that the installed `vite` package reports an unexpected version:
reinstall it.

### Invalid `report` option

These follow `report:`, `report.json:`, `report.brotli:`, `report.terminal:`, or `report.html:`
in a `ConfigValidationError`
(`Invalid Framework Shield configuration:`), next to Core's own problems:

```text
expected an object, received {received}.
```

```text
unknown option "{key}". Valid options: "json", "brotli", "terminal", "html".
```

```text
expected a string, received {received}.
```

```text
expected a non-empty path.
```

```text
expected a boolean, received {received}.
```

```text
expected "summary" or "detailed", received {received}.
```

```text
report.json and report.html are the same file "{path}". Choose two different paths.
```

Give the HTML report its own path, for example `reports/fs.html` next to `reports/fs.json`.

Set `report` to an object with only `json` and `html`, non-empty paths, `brotli`, a boolean, and
`terminal`,
`'summary'` or `'detailed'`: `report: { json: 'reports/fs.json', brotli: true, terminal: 'detailed', html: 'reports/fs.html' }`.

```text
"{path}" is inside {option} ("{dir}"), which is deployed. Choose a path outside of it.
```

`{option}` is `build.outDir` or `publicDir`. Write the report outside of both, for example to
`reports/`. Symlinks are followed: a link into `outDir` is rejected too.

### `optimize` has no effect

```text
[framework-shield] optimize is enabled, but Framework Shield has no built-in optimizer, so it performs no built-in optimization. The build output is not modified by this option.
```

A warning. Remove `optimize: true`; nothing is optimized either way.

### Audit skipped

Informational. No analyzer runs, and no report is written.

```text
[framework-shield] Audit skipped: the build failed, so its output is not audited and the build error is kept.
```

Fix the build error shown by Vite.

```text
[framework-shield] Audit skipped: this is a "{consumer}" build; only the client output is audited.
```

```text
[framework-shield] Audit skipped: this is a server (SSR) build; only the client output is audited.
```

Expected for server builds: the first on Vite 6 to 8, the second on Vite 5. Run the client build to
audit the output that is served to browsers.

```text
[framework-shield] Audit skipped: build.write is false, so no output was written to disk.
```

Expected when `build.write` is `false`: there is no output on disk to audit.

```text
[framework-shield] Audit skipped: audit is disabled in the Framework Shield options.
```

Expected with `audit: false`.

When `report.json` is set, a skip message ends with:

```text
The JSON report was not updated.
```

When `report.html` is set, it ends with:

```text
The HTML report was not updated.
```

A report from an earlier build is kept as it was. Check its contents before relying on it.

### JSON report

```text
[framework-shield] Report written to {path}
```

Informational.

### Build failed

```text
[framework-shield] Build failed: {reasons}
```

Thrown at the end of `vite build` (exit code 1), or printed as an error in watch mode. The reasons
are the report's (for example `The audit found 1 finding at or above "medium".`), then the plugin's
own, below. Read the findings in the summary or the JSON report, fix them, or adjust `failOn` and
`rules`.

```text
the Framework Shield report requires the build to fail.
```

Only if the report fails the build without giving a reason. Read the JSON report.

```text
The JSON report could not be written to "{path}" ({code}).
```

`{code}` is the file system error code, such as `EACCES` (no permission), `ENOSPC` (disk full), or
`ENOTDIR` (a parent is a file). Fix the destination; a previous report there is left intact.

```text
The JSON report was not written: {reason}
```

A build environment writes to `build.outDir` or `publicDir` that the main configuration did not, so
the check before the build could not catch it. `{reason}` is the `"{path}" is inside …` message
above. Move the report outside of the environment's output.

```text
The HTML report could not be written to "{path}" ({code}).
```

The same for the HTML report, which is written after the JSON report: a JSON report that could
be written is kept.

```text
The HTML report was not written: {reason}
```

The same as for the JSON report: `{reason}` is the `"{path}" is inside …` message above.

## Compatibility

| Vite  | Tested version | Node.js tested   | Status                                     |
| ----- | -------------- | ---------------- | ------------------------------------------ |
| 5.x   | 5.4.21         | 20.19.1, 22.24.0 | ✅ Tested                                  |
| 6.x   | 6.4.6          | 20.19.1, 22.24.0 | ✅ Tested                                  |
| 7.x   | 7.3.8          | 20.19.1, 22.24.0 | ✅ Tested                                  |
| 8.x   | 8.4.4          | 20.19.1, 22.24.0 | ✅ Tested                                  |
| 4.x   | 4.5.14         | 20.19.1, 22.24.0 | ❌ Rejected, verified with a real build    |
| ≤ 3.x | –              | –                | ❌ Rejected, verified by unit tests only   |
| ≥ 9.x | –              | –                | ❌ Rejected as not tested yet (unit tests) |

Supported means: within the peer range `^5.0.0 || ^6.0.0 || ^7.0.0 || ^8.0.0` and Node.js
`^20.19.0 || >=22.12.0`. Tested means: the exact versions above passed every compatibility test.
Not tested: other Vite releases of the same majors (expected to work, not verified), Node.js versions
other than 20.19.1 and 22.24.0 (Node.js 24 included), Windows, and projects with more than one
client environment. See [compatibility.md](compatibility.md) for every package.

### Compatibility tests

`pnpm test:compat:vite` (part of `pnpm test:compat`) packs `@framework-shield/core` and
`@framework-shield/vite` with `pnpm pack`,
installs the tarballs and a pinned Vite into temporary vanilla projects (`index.html`,
`src/main.js`, `src/server.js`, no Vue), and runs the real Vite CLI with each Node.js version. It
removes the temporary projects afterwards, also on failure, and exits with code 1 when a check fails.
It is not part of `pnpm test`.

Requirements: registry access or a pnpm store that already has the Vite versions and their
dependencies, and Node.js 20.19.1 and 22.24.0, from nvm or from `NODE_20_19_1` and `NODE_22_24_0`
(paths of the binaries). Nothing falls back to the workspace: a failed install fails the run.

Every check runs for Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4, each on Node.js 20.19.1 and 22.24.0:

| Check                                    | Expected                                                                                                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adapter resolves the project's Vite      | The installed adapter, its `vite`, and its core resolve inside the project, never the workspace, and `vite` is the pinned version                                                 |
| Clean build                              | Summary with `Result: pass`, exit code 0                                                                                                                                          |
| Audit failure                            | Source map with `sourceMaps: 'forbid'` and `failOn: 'medium'`: `Build failed`, exit code 1                                                                                        |
| Default `failOn`                         | The same source map: a medium finding, exit code 0                                                                                                                                |
| `vite build --ssr`                       | Skipped, no audit, exit code 0                                                                                                                                                    |
| `build.write: false`, `audit: false`     | Skipped, exit code 0                                                                                                                                                              |
| Syntax error in the application          | Skipped; the original error is shown, exit code 1                                                                                                                                 |
| `report.json`                            | Written with schema version 2, for a passing and a failing build                                                                                                                  |
| `report.json` in `outDir` or `publicDir` | Rejected before the build, exit code 1                                                                                                                                            |
| Development server                       | Serves the page; the plugin prints nothing (with `optimize: true`, which it warns about in builds)                                                                                |
| `vite build --app` (Vite 6 to 8)         | The client environment is audited once, the SSR environment skipped; not applicable to Vite 5                                                                                     |
| Watch mode                               | Initial audit passes; a rebuild over a budget prints the failure, keeps the watcher alive, and writes a failing report; the next rebuild is audited again and replaces the report |

Vite 4.5.14 is rejected on both Node.js versions with the unsupported Vite version message above.

## Limitations

- With `build.emptyOutDir: false`, leftover files of earlier builds are audited too.
- In watch mode, a failure does not end the process; gate deployments with a normal `vite build`.
- Several client environments write the same `report.json`; the last one wins.
- The report path checks cover symlinks that exist when the check runs. A symlink created between the
  check and the write, or a destination on a network or case-insensitive file system that names
  `outDir` differently, is not detected.
- Vite prints the stack trace of a build failure, with absolute paths.
- Not tested: Windows, Node.js 24, Vite releases other than the tested versions, and more than one
  client environment.
