# Vite plugin

> **In development (Phase 5).** The plugin audits the client output of `vite build` and can write a
> JSON report. It is tested with Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 on Node.js 20.19.1 and 22.24.0
> ([compatibility tests](#compatibility-tests)).

```ts
// vite.config.ts
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    frameworkShield({ sourceMaps: 'forbid', report: { json: 'reports/framework-shield.json' } }),
  ],
})
```

## API

```ts
export interface FrameworkShieldViteOptions extends FrameworkShieldConfig {
  /** Adapter only. Never passed to Core. */
  readonly report?: {
    /** Path of the JSON report, relative to the Vite root. Opt-in. */
    readonly json?: string
  }
}
export function frameworkShield(options?: FrameworkShieldViteOptions): Plugin
```

The options are the Framework Shield configuration ([configuration.md](configuration.md)) plus
`report`, which only the plugin reads: it is removed before the rest is validated by Core, and is
not part of the configuration or of the report.

Analyzers use Core's defaults for `required` (see [The audit](#the-audit)); the plugin has no
option to change them. A shared Core option would be considered in Phase 9 if real use cases need
one.

| Property  | Value              | Meaning                                                  |
| --------- | ------------------ | -------------------------------------------------------- |
| `name`    | `framework-shield` |                                                          |
| `apply`   | `build`            | Only `vite build`; the development server is unaffected. |
| `enforce` | `post`             | Runs after the other plugins.                            |

## Checks when the plugin is created

`frameworkShield()` runs these checks when `vite.config` is loaded, so problems surface before the
build starts:

| Check         | Requirement                                 | When it fails                                                                              |
| ------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Node.js       | `^20.19.0 \|\| >=22.12.0`                   | Error naming the detected version and pointing to the CLI.                                 |
| Vite          | Major 5, 6, 7, or 8                         | Error; Vite 4 and older point to the CLI, Vite 9 and newer are reported as not tested yet. |
| Configuration | Valid Framework Shield options and `report` | `ConfigValidationError` from Core, listing every problem: Core's first, then `report`'s.   |

The Vite version comes from `import { version } from 'vite'`, which Vite 5 to 8 all export
(`this.meta.viteVersion` only exists from Vite 7). Untested majors are rejected rather than allowed
silently; the range is extended only after compatibility tests.

`optimize: true` logs a warning through Vite's logger: Framework Shield has no built-in optimizer, so
it performs no built-in optimization and does not modify the build output.

## The audit

After Vite has written the output, the plugin audits it in `closeBundle`:

1. It skips the audit, with an informational log line, when:

   | Skip reason          | How it is detected                                                                                               |
   | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
   | The build failed     | `closeBundle` received an error.                                                                                 |
   | A server build       | Vite 6 to 8: the environment's `consumer` is not `client` (unknown values included). Vite 5: `build.ssr` is set. |
   | `build.write: false` | No output was written to disk.                                                                                   |
   | `audit: false`       | The audit is disabled in the options.                                                                            |

   A skipped build runs no analyzer and creates no report.

2. Otherwise it scans `build.outDir`, resolved against `root`, from the configuration of the build
   environment (Vite 6 to 8) or the resolved configuration (Vite 5).
3. It runs five analyzers, each with its default `required`:

   | Analyzer                                                 | `required` |
   | -------------------------------------------------------- | ---------- |
   | Framework fingerprints                                   | `false`    |
   | Source maps ([docs](source-maps.md))                     | `true`     |
   | Development artifacts ([docs](development-artifacts.md)) | `true`     |
   | Budgets ([docs](budgets.md))                             | `true`     |
   | Metadata comments ([docs](metadata.md))                  | `false`    |

   Turning a rule `off` in `rules` drops its findings, but does not disable its analyzer or change
   whether the analyzer is required.

4. It prints the text summary through Vite's logger.
5. It writes the JSON report, when `report.json` is set (see [JSON report](#json-report)).
6. When `report.outcome.failBuild` is `true`, or the requested JSON report could not be written, it
   throws `[framework-shield] Build failed: <reasons>`, which fails `vite build`. The reasons are the
   report's, then the report-writing failure. The plugin has no audit failure logic of its own. In
   watch mode it prints the same message as an error instead (see [Watch mode](#watch-mode)).

Never throwing after a build error matters: on Vite 8, an error thrown in `closeBundle` replaces the
original build error in the output.

## Watch mode

With `vite build --watch` (`this.meta.watchMode` is `true`), a failure is printed through Vite's
`logger.error` instead of thrown. The watcher keeps running and audits every rebuild. The JSON report
is written first and keeps `outcome.failBuild: true`: the audit does not pass, the watcher just
survives it.

This replaces the Phase 5 STEP 2 decision to fail the same way in every mode. Tests with real watch
builds on Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 showed that an error thrown in `closeBundle`, or
reported with `this.error()`, ends the watch process with an uncaught exception, and that Vite 8 then
shows `plugin threw an error` without the message. A build error in the application does not end the
watcher, and a watched build has no exit code to fail.

A JSON report that cannot be written is printed as an error in watch mode too, for the same reason.

## JSON report

`report: { json: 'reports/framework-shield.json' }` writes the report, `formatJsonReport` of
[report schema v1](reporting.md), to that path, resolved against the Vite root. It is opt-in.

| Rule                | Behavior                                                                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation          | When `frameworkShield()` is called: `report` must be a plain object with only `json`, and `json` a non-empty string.                                                                                                                   |
| Forbidden locations | Inside `build.outDir` or `publicDir` (copied into `outDir`): both are deployed. Checked in `configResolved`, before the build, and again in `closeBundle` with the build environment's configuration.                                  |
| Path checks         | By path segments, not string prefixes: `dist-report/` is allowed next to `dist/`. Symlinks in the existing parent directories are resolved, so a link into `outDir` is rejected too. The report file itself is replaced, not followed. |
| Writing             | The parent directories are created. The report is written to a temporary file in the same directory and renamed, so the file is either the previous report or the complete new one. The temporary file is removed when writing fails.  |
| Order               | After the text summary and before the build fails, so a failed build still leaves its report.                                                                                                                                          |
| Write failure       | Fails the build, naming the path relative to the root and the error code (`EACCES`, `ENOSPC`, …). It is an adapter failure: `report.outcome` is not changed.                                                                           |
| Skipped builds      | Nothing is written or deleted; the skip message says the report was not updated, so a previous report stays.                                                                                                                           |
| Messages            | Paths are shown relative to the Vite root, never absolute: `[framework-shield] Report written to reports/framework-shield.json`.                                                                                                       |

## Compatibility tests

`pnpm test:compat` packs `@framework-shield/core` and `@framework-shield/vite` with `pnpm pack`,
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
| `report.json`                            | Written with schema version 1, for a passing and a failing build                                                                                                                  |
| `report.json` in `outDir` or `publicDir` | Rejected before the build, exit code 1                                                                                                                                            |
| Development server                       | Serves the page; the plugin prints nothing (with `optimize: true`, which it warns about in builds)                                                                                |
| `vite build --app` (Vite 6 to 8)         | The client environment is audited once, the SSR environment skipped; not applicable to Vite 5                                                                                     |
| Watch mode                               | Initial audit passes; a rebuild over a budget prints the failure, keeps the watcher alive, and writes a failing report; the next rebuild is audited again and replaces the report |

Vite 4.5.14 is rejected on both Node.js versions with `The Framework Shield Vite plugin supports
Vite 5, 6, 7, 8, but this is Vite 4.5.14. Use the Framework Shield CLI …`.

### Limitations

- With `build.emptyOutDir: false`, files left by earlier builds are in `outDir` and are audited
  too. The plugin does not delete, ignore, or classify files as stale.
- In watch mode, a failure does not end the process: anything watching only the exit code does not
  see it. Use a normal `vite build` to gate a deployment.
- Not tested: Windows, Node.js 24, Vite releases other than the tested versions, and projects with
  more than one client environment (the `--app` test has one client and one SSR environment).
- Vite prints the stack trace of the build failure error, as it does for every plugin error. The
  stack trace contains absolute paths; the messages of the plugin do not.
- Several client environments in one build write the same `report.json`: the last one to finish
  replaces the others. Reports are not merged or named per environment.
- Only one file is written atomically; nothing is atomic across several files.
- The path checks cover symlinks that exist when the check runs. A symlink created between the check
  and the write, or a destination on a network or case-insensitive file system that names `outDir`
  differently, is not detected.

## Status

| Part                                   | State                |
| -------------------------------------- | -------------------- |
| Plugin contract and version checks     | Implemented (STEP 1) |
| Audit of the client output             | Implemented (STEP 2) |
| JSON report                            | Implemented (STEP 3) |
| Compatibility tests on Vite 5, 6, 7, 8 | Implemented (STEP 4) |
