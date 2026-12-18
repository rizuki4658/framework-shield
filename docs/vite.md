# Vite plugin

> **In development (Phase 5).** The plugin audits the client output of `vite build`. There is no
> JSON report yet (STEP 3), and the Vite majors are not compatibility-tested in CI yet (STEP 4).

```ts
// vite.config.ts
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [frameworkShield({ sourceMaps: 'forbid' })],
})
```

## API

```ts
export type FrameworkShieldViteOptions = FrameworkShieldConfig
export function frameworkShield(options?: FrameworkShieldViteOptions): Plugin
```

The options are the Framework Shield configuration ([configuration.md](configuration.md)); there are
no adapter-specific options yet.

| Property  | Value              | Meaning                                                  |
| --------- | ------------------ | -------------------------------------------------------- |
| `name`    | `framework-shield` |                                                          |
| `apply`   | `build`            | Only `vite build`; the development server is unaffected. |
| `enforce` | `post`             | Runs after the other plugins.                            |

## Checks when the plugin is created

`frameworkShield()` runs these checks when `vite.config` is loaded, so problems surface before the
build starts:

| Check         | Requirement                    | When it fails                                                                              |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| Node.js       | `^20.19.0 \|\| >=22.12.0`      | Error naming the detected version and pointing to the CLI.                                 |
| Vite          | Major 5, 6, 7, or 8            | Error; Vite 4 and older point to the CLI, Vite 9 and newer are reported as not tested yet. |
| Configuration | Valid Framework Shield options | `ConfigValidationError` from Core, listing every problem.                                  |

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
5. When `report.outcome.failBuild` is `true`, it throws
   `[framework-shield] Build failed: <reasons of the report>`, which fails `vite build`. The plugin
   has no failure logic of its own.

Never throwing after a build error matters: on Vite 8, an error thrown in `closeBundle` replaces the
original build error in the output.

### Verified behavior

Checked with Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 on Node.js 22, with the packed packages in a
minimal project (not yet automated; STEP 4 adds the tests):

| Scenario                                                   | Result on all four majors                         |
| ---------------------------------------------------------- | ------------------------------------------------- |
| Clean client build                                         | Summary printed, exit code 0                      |
| Source map with `sourceMaps: 'forbid'`, `failOn: 'medium'` | Summary, then `Build failed`, exit code 1         |
| The same with the default `failOn`                         | Summary, exit code 0                              |
| `vite build --ssr`                                         | Skipped, exit code 0                              |
| `build.write: false`, `audit: false`                       | Skipped, exit code 0                              |
| Syntax error in the application                            | Skipped; the original error is shown, exit code 1 |

### Limitations

- With `build.emptyOutDir: false`, files left by earlier builds are in `outDir` and are audited
  too. The plugin does not delete, ignore, or classify files as stale.
- Watch mode (`vite build --watch`) audits every rebuild in the same way, but its behavior (whether
  the watcher survives an audit error) is not verified yet.
- Vite prints the stack trace of the build failure error, as it does for every plugin error.

## Status

| Part                                   | State                                             |
| -------------------------------------- | ------------------------------------------------- |
| Plugin contract and version checks     | Implemented (STEP 1)                              |
| Audit of the build output              | Not yet (STEP 2)                                  |
| JSON report                            | Not yet (STEP 3)                                  |
| Compatibility tests on Vite 5, 6, 7, 8 | Not yet (STEP 4); all majors are still 🎯 targets |
