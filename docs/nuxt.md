# Nuxt module

`@framework-shield/nuxt` audits the final public output of `nuxi build` and `nuxi generate`: source
map policy, development builds of Vue, performance budgets, metadata comments, and framework
fingerprints. It never changes the build output. It is tested with Nuxt 3.15.4, 3.21.11, and 4.7.1,
with the Vite builder ([Compatibility](#compatibility)).

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

Every configuration on this page is built with the real Nuxt CLI by the tests (`pnpm test`), and
[`examples/nuxt`](../examples/nuxt) is quoted unchanged.

## Installation

```bash
pnpm add -D @framework-shield/nuxt
```

Requirements: Node.js `^20.19.0 || >=22.12.0` and Nuxt 3.15 or later, or Nuxt 4, within Nuxt's own
Node.js range (Nuxt 4.7 requires `^22.22.3 || ^24.15.0 || >=26.0.0`). Older projects can audit their
build output with the CLI.

## Quick start

<!-- example-build: exit=0; check=summary -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
})
```

`nuxi build` and `nuxi generate` then print a summary once the public output is complete:

```text
Framework Shield
Audit: passed (fail on: critical)
Findings: 14 (critical 0, high 0, medium 0, low 0, informational 14)
Optimization: not run
Result: pass
```

The module does nothing in `nuxi dev`.

## Configuration reference

The options go under the `frameworkShield` key of `nuxt.config`:

| Option            | Default      | Description                                                                                                                                                        |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audit`           | `true`       | Run the audit. `false` skips it.                                                                                                                                   |
| `sourceMaps`      | `'hidden'`   | Source map policy: `'hidden'`, `'forbid'`, or `'allow'` ([source-maps.md](source-maps.md)).                                                                        |
| `failOn`          | `'critical'` | Lowest severity that fails the build, or `'never'`.                                                                                                                |
| `rules`           | `{}`         | Rule id to `'off'` or a severity.                                                                                                                                  |
| `budgets`         | `{}`         | Size limits in bytes per category ([budgets.md](budgets.md)).                                                                                                      |
| `optimize`        | `false`      | Has no effect in the module: there is no built-in optimizer ([optimization.md](optimization.md)). It warns.                                                        |
| `report.json`     | not set      | Path of the JSON report, relative to the Nuxt root directory. Module only ([JSON report](#json-report)).                                                           |
| `report.brotli`   | `false`      | Also measure Brotli sizes in the report metrics (slow). Always on when `budgets.compression` is `'brotli'`.                                                        |
| `report.terminal` | `'summary'`  | `'detailed'` prints every finding, the bundle sizes, and diagnostics after the summary ([detailed report](reporting.md#detailed-terminal-report)). Never in color. |
| `report.html`     | not set      | Path of the HTML report, relative to the Nuxt root directory ([HTML report](#html-report)).                                                                        |

`frameworkShield: false` disables the module. The Core options are described in
[configuration.md](configuration.md). `report` is read by the module only: it is removed before Core
validates the rest, and is not part of the configuration or of the report. Options passed as module
options (`modules: [['@framework-shield/nuxt', { … }]]`) are rejected, so they are never ignored
silently.

Problems are reported when Nuxt sets the module up, before the build starts, as one
`ConfigValidationError` that lists every problem: Core's first, then `report`'s.

### Analyzers

Every audit runs Core's default analyzers (`createDefaultAnalyzerRegistry()`), the same as the Vite
plugin, each with its default `required`. A required analyzer that fails makes the audit incomplete,
which fails the build. The module has no option to change `required`.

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

### Basic, CI gating, and budgets

The example project keeps three configurations in one `nuxt.config.ts`. `nuxi` has no option to
choose a configuration file, so they are [environment overrides](https://nuxt.com/docs/getting-started/configuration#environment-overrides)
chosen with `--envName`:

<!-- example-file: nuxt.config.ts -->

```ts
// Three configurations of the Framework Shield module, chosen with --envName:
// `nuxi build` (basic), `nuxi build --envName ci`, and `nuxi build --envName budget`.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  // /about is prerendered by `nuxi build` too, so its HTML is in the public output.
  routeRules: { '/about': { prerender: true } },
  $env: {
    // Fails the build on medium or more severe findings, such as a source map
    // left in the output, and writes the report for the CI job to keep.
    ci: {
      frameworkShield: {
        sourceMaps: 'forbid',
        failOn: 'medium',
        report: { json: 'reports/framework-shield.json' },
      },
    },
    // Fails the build when the gzip size of the scripts or of the whole public
    // output is over budget. Budget findings are medium, so failOn must be
    // medium or lower.
    budget: {
      frameworkShield: {
        failOn: 'medium',
        budgets: {
          compression: 'gzip',
          script: { total: 100_000 },
          all: { total: 150_000 },
        },
      },
    },
  },
})
```

```bash
nuxi build                   # basic: every finding reported, only critical ones fail the build
nuxi build --envName ci      # CI gating: fails on medium findings, writes the JSON report
nuxi build --envName budget  # budgets: fails when the gzip sizes are over budget
nuxi generate                # the same audit for a fully static site
```

In CI, `nuxi build --envName ci` exits with code 1 when the audit fails, and the report is written
before that, so the job can keep it either way. Keep the report outside of the deployed output: paths
inside `.output` or `public/` are rejected.

### Static generation

`nuxi generate` prerenders every page; the audit covers the generated HTML with the rest of the
public output:

<!-- example-build: args=generate; exit=0; check=static -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  frameworkShield: {
    report: { json: 'reports/framework-shield.json' },
  },
})
```

### Hybrid prerendering

Routes prerendered by `nuxi build` through `routeRules` are written to the public output, so their
HTML is audited too:

<!-- example-build: args=build; exit=0; check=hybrid -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  routeRules: { '/about': { prerender: true } },
  frameworkShield: {
    report: { json: 'reports/framework-shield.json' },
  },
})
```

### Source map policies

`hidden` (the default) allows source maps that the bundle does not reference, for an error
monitoring service; `sourcemap.client: 'hidden'` makes Nuxt write them that way:

<!-- example-build: exit=0; check=source-maps-hidden -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  sourcemap: { client: 'hidden' },
  frameworkShield: {
    sourceMaps: 'hidden',
    report: { json: 'reports/framework-shield.json' },
  },
})
```

`hidden` is not a protection on its own: deployed `.map` files can still be downloaded by anyone who
guesses their URL. To deploy source maps on purpose, use `allow`; they are still reported, as
informational findings:

<!-- example-build: exit=0; check=source-maps-allow -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  sourcemap: { client: true },
  frameworkShield: {
    sourceMaps: 'allow',
    report: { json: 'reports/framework-shield.json' },
  },
})
```

`forbid` rejects every source map in the public output, a medium finding for each:

<!-- example-build: exit=1; check=source-maps-forbid -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  sourcemap: { client: true },
  frameworkShield: {
    sourceMaps: 'forbid',
    failOn: 'medium',
    report: { json: 'reports/framework-shield.json' },
  },
})
```

Nuxt's client source maps also contain absolute paths of the build machine, which
`hardening/source-map-local-path` reports as medium findings whatever the policy (only their number,
never the paths). With `failOn: 'medium'`, these fail the build too.

Nuxt writes server source maps to `.output/server` by default; they are not audited.

### Turning rules off or changing their severity

<!-- example-build: exit=1; check=rules -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  frameworkShield: {
    failOn: 'high',
    rules: {
      // Not reported. The fingerprint analyzer still runs.
      'fingerprint/vue-global-flag': 'off',
      // Reported as high, so the build fails with failOn: 'high'.
      'fingerprint/nuxt-payload-global': 'high',
    },
    report: { json: 'reports/framework-shield.json' },
  },
})
```

Fingerprint rules can be raised to `high` at most.

### Compressed public assets

With `nitro.compressPublicAssets`, Nitro writes `.gz` and `.br` variants next to the public files.
They are deployed, so they are audited like any other file and count toward budget totals:

<!-- example-build: exit=0; check=compressed -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  nitro: { compressPublicAssets: true },
  frameworkShield: {
    // A raw size budget for everything deployed, compressed variants included.
    budgets: { compression: 'none', all: { total: 100_000 } },
    report: { json: 'reports/framework-shield.json' },
  },
})
```

This configuration exceeds its budget on purpose: the finding is medium, below the default
`failOn: 'critical'`, so the build passes and the report shows the measured total.

### Silent logging

With `logLevel: 'silent'`, the module prints nothing, neither the summary nor its warnings. The audit
still runs, the report is still written, and a failing audit still fails the build:

<!-- example-build: exit=0; check=silent -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  logLevel: 'silent',
  frameworkShield: {
    report: { json: 'reports/framework-shield.json' },
  },
})
```

## Audit behavior

### Lifecycle

When Nuxt sets the module up, it checks Node.js (`^20.19.0 || >=22.12.0`) and the running Nuxt
version (`nuxt._version`), and validates the options. In `nuxi build` and `nuxi generate`, it audits
at Nitro's `compiled` hook, registered through Nuxt's `nitro:init` hook.

The module is a plain Nuxt module function, without `@nuxt/kit`: Nuxt reads its metadata through
`getMeta()` (`name: '@framework-shield/nuxt'`, `configKey: 'frameworkShield'`), and the module reads
`nuxt.options.frameworkShield` itself. It runs at most once per Nuxt instance, even when it is
registered twice.

### What is audited

The final public output of Nitro: `nitro.options.output.publicDir`, as resolved (`.output/public` by
default, but never assumed). It holds what is deployed to browsers: the client JavaScript and CSS, the
files of `public/`, prerendered HTML, and compressed variants.

Not audited: the server output (`.output/server`), the intermediate client build
(`.nuxt/dist/client`), and HTML rendered by the server at runtime, which is not a build artifact.

### Why `compiled`

The hook was chosen from the order and the content of the hooks, observed with Nuxt 3.15.4, 3.21.11,
and 4.7.1 (nitropack 2.14.0), in a project with `public/robots.txt` and two pages:

| Hook                                             | `nuxi build` | With a prerendered route | `nuxi generate`       |
| ------------------------------------------------ | ------------ | ------------------------ | --------------------- |
| `nitro:init`, `build:done`, `nitro:build:before` | empty        | empty                    | empty                 |
| `prerender:done`                                 | –            | prerendered HTML only    | prerendered HTML only |
| `nitro:build:public-assets`                      | complete     | complete                 | complete              |
| `compiled`                                       | complete     | complete                 | complete              |

Nitro prerenders before it copies the public assets, so `prerender:done` sees no JavaScript and no
`public/` files. At `compiled`, the public output is complete, compressed variants included
(`nitro.compressPublicAssets`), and the server output is written. An error thrown there ends
`nuxi build` and `nuxi generate` with exit code 1 and shows its message.

### Skipped builds

| Condition                                                  | Behavior                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `nuxi dev`                                                 | No hook is registered.                                                                      |
| `nuxi prepare`, `nuxi typecheck` (`nuxt.options._prepare`) | No hook is registered.                                                                      |
| `frameworkShield: false`                                   | The module does nothing, not even validation. Nuxt 4 does not call the module; Nuxt 3 does. |
| `audit: false`                                             | A skip message; no analyzer runs, and no report is created.                                 |
| `nitro.noPublicDir: true`                                  | A skip message: there is no public output to audit. The build does not fail.                |
| The client build or prerendering fails                     | Nitro never reaches `compiled`: nothing is audited, and the original error is kept.         |

### When the build fails

The module prints the text summary, writes the JSON report when requested, and then throws
`[framework-shield] Build failed: <reasons>` when:

- `report.outcome.failBuild` is `true`: a finding at or above `failOn`, or a required analyzer that
  failed. The reasons are the report's. The module has no failure logic of its own.
- A requested JSON or HTML report could not be written. These reasons come after the report's.
- The public directory should exist but cannot be read. The path is named relative to the Nitro root,
  with the error code, never as an absolute path.

`nuxi build` and `nuxi generate` then exit with code 1. With `optimize: true`, the module warns at
`nitro:init`, in builds only: there is no built-in optimizer, so nothing is optimized or modified.

### JSON report

`report: { json: 'reports/framework-shield.json' }` writes the report, `formatJsonReport` of
[report schema v2](reporting.md), to that path, resolved against `nuxt.options.rootDir`. It is
opt-in, and its validation messages are the same as the Vite plugin's.

| Rule                | Behavior                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metrics             | Raw and gzip sizes per category of the public output; Brotli sizes too with `report.brotli: true` or `budgets.compression: 'brotli'` ([metrics](reporting.md#metrics)). Not measured when a file cannot be read.                                          |
| Forbidden locations | The whole Nitro output directory (`nitro.options.output.dir`, `.output` by default: public, server, and `nitro.json`), and every directory Nitro copies into the public output (`nitro.options.publicAssets`): Nuxt's `public/` and its generated assets. |
| When checked        | At `nitro:init`, before the build: a forbidden path fails it with exit code 1, before `.output` is written. Again at `compiled`, right before writing, in case another module changed the directories.                                                    |
| Path checks         | Core's `isPathInside`: by path segments, and with symlinks resolved, so `.output-reports/` is allowed and a link into `.output` is not. Nuxt 3 keeps `dir.public` relative to the source directory and Nuxt 4 resolves it; both are covered.              |
| Writing             | Core's `writeReportFile`: parent directories created, a temporary file renamed onto the report, the temporary file removed on failure.                                                                                                                    |
| Order               | After the summary and before the build fails, so a failed audit still leaves its report.                                                                                                                                                                  |
| Write failure       | Fails the build, naming the path relative to the root and the error code. It is a module failure: `report.outcome` is not changed. When the audit fails too, its reasons come first.                                                                      |
| Skipped audits      | With `audit: false` or `noPublicDir`, nothing is written or deleted, and the skip message ends with `The JSON report was not updated.`                                                                                                                    |
| Failed builds       | When the client build or prerendering fails, Nitro never reaches `compiled`: the previous report stays as it was, and no message says so.                                                                                                                 |

### HTML report

`report: { html: 'reports/framework-shield.html' }` writes `formatHtmlReport`, a self-contained page
for a browser or a CI artifact ([HTML report](reporting.md#html-report)), to that path, resolved
against `nuxt.options.rootDir`. It is opt-in and works with or without `report.json`.

| Rule      | Behavior                                                                                                                                                       |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locations | The same as `report.json`: never inside the Nitro output or a public asset directory, checked at `nitro:init` and at `compiled`.                               |
| Same file | `report.json` and `report.html` must be different files; the same file, also through a symlink, is rejected when the module is set up and again at `compiled`. |
| Order     | After the summary and the JSON report, before the build fails.                                                                                                 |
| Writing   | Atomic, like the JSON report. A write failure fails the build with `The HTML report could not be written to "{path}" ({code}).`                                |
| Skipped   | Nothing is written or deleted; the skip message ends with `The HTML report was not updated.`                                                                   |

### Detailed terminal report

`report: { terminal: 'detailed' }` prints `formatTerminalReport` instead of the text summary: the
same summary first, then every finding by severity, the bundle sizes, and the diagnostics
([detailed terminal report](reporting.md#detailed-terminal-report)). It is one `info` message
through the module's logger (see [Logging](#logging)), without color, since build logs often go to
files and CI. It does not need `report.json`, and changes nothing else.

### Logging

The module prints through a logger derived from Nitro's, `nitro.logger.create({ level:
nuxt.options.logLevel })`: the summary (or the detailed report) and the skip messages as `info`, the `optimize` warning as
`warn`. Nuxt 4 sets Nitro's own logger to warnings only during builds (`logLevel: 1` for Nitro in
`@nuxt/nitro-server` 4.7.1; Nuxt 3 keeps 3), which would hide the summary. The derived logger follows
the Nuxt log level instead and does not change Nitro's logger:

| `logLevel` (Nuxt) | Summary and skip messages | `optimize` warning | A failing audit                |
| ----------------- | ------------------------- | ------------------ | ------------------------------ |
| `info` (default)  | shown                     | shown              | fails the build, message shown |
| `verbose`         | shown                     | shown              | fails the build, message shown |
| `silent`          | hidden                    | hidden             | fails the build, message shown |

Checked with real builds of Nuxt 3.15.4, 3.21.11, and 4.7.1 (consola 3.4.2). The failure is thrown,
not logged, so it does not depend on the log level.

## Troubleshooting

Every message the module shows, exactly as it appears. `{name}` stands for a value: a version, a path
relative to the Nuxt root, an error code, or the reasons of the report.

### Unsupported Node.js version

```text
The Framework Shield Nuxt module requires Node.js ^20.19.0 || >=22.12.0, but this is Node.js {version}. Use the Framework Shield CLI to audit the build output instead.
```

Thrown when Nuxt sets the module up. Upgrade Node.js, within the range of your Nuxt version, or audit
the output with the CLI.

### Unsupported Nuxt version

```text
The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt {version}. Use the Framework Shield CLI to audit the build output instead.
```

```text
The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt {version}. Nuxt {major} has not been tested with the module yet. Use the Framework Shield CLI to audit the build output instead.
```

```text
The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but the Nuxt version could not be read. Use the Framework Shield CLI to audit the build output instead.
```

The module reads the version of the running Nuxt. Nuxt 3.14 and older are not supported; Nuxt 5 and
later are rejected until they are tested. Use a supported Nuxt or the CLI. The last message means that
Nuxt did not report its version: check the installation.

### Options in `modules`

```text
The Framework Shield Nuxt module reads its options from the frameworkShield key of nuxt.config, not from module options in modules. Move them to frameworkShield.
```

Move the options from `modules: [['@framework-shield/nuxt', { … }]]` to `frameworkShield: { … }`.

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

`{option}` is `nitro.output.dir` (the whole `.output`), `dir.public` (Nuxt's `public/`), or
`nitro.publicAssets` (another directory Nitro copies into the public output). Write the report outside
of them, for example to `reports/`. Symlinks are followed: a link into `.output` is rejected too.

### `optimize` has no effect

```text
[framework-shield] optimize is enabled, but Framework Shield has no built-in optimizer, so the Nuxt module performs no optimization and does not modify the build output. Custom optimizers run only through Core's runOptimization, which the module does not call.
```

A warning. Remove `optimize: true`; nothing is optimized either way.

### Audit skipped

Informational. No analyzer runs, and no report is written.

```text
[framework-shield] Audit skipped: audit is disabled in the Framework Shield options.
```

Expected with `audit: false`.

```text
[framework-shield] Audit skipped: Nitro writes no public directory (nitro.noPublicDir is true), so there is no public output to audit.
```

Expected with `nitro.noPublicDir: true`: there is no public output to audit.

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

Thrown at the end of `nuxi build` or `nuxi generate` (exit code 1). The reasons are the report's (for
example `The audit found 1 finding at or above "medium".`), then the module's own, below. Read the
findings in the summary or the JSON report, fix them, or adjust `failOn` and `rules`.

```text
the Framework Shield report requires the build to fail.
```

Only if the report fails the build without giving a reason. Read the JSON report.

```text
The public output directory "{path}" could not be read ({problem}).
```

The public output that Nitro should have written cannot be read: `{problem}` is an error code such as
`EACCES`, or `missing or not a directory`. Check `nitro.output.publicDir` and the build.

```text
The JSON report could not be written to "{path}" ({code}).
```

`{code}` is the file system error code, such as `EACCES` (no permission), `ENOSPC` (disk full), or
`EEXIST`/`ENOTDIR` (a parent is a file). Fix the destination; a previous report there is left intact.

```text
The JSON report was not written: {reason}
```

Another module changed Nitro's output directories after `nitro:init`, so the report path became
forbidden; `{reason}` is the `"{path}" is inside …` message above. Move the report.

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

| Nuxt                   | Tested version | Node.js tested            | Status                                                  |
| ---------------------- | -------------- | ------------------------- | ------------------------------------------------------- |
| 3.15.x                 | 3.15.4         | 20.19.1, 22.24.0, 24.24.0 | ✅ Tested (`generate` with unstorage 1.17.5, see below) |
| 3.21.x                 | 3.21.11        | 20.19.1, 22.24.0, 24.24.0 | ✅ Tested                                               |
| 4.7.x                  | 4.7.1          | 22.24.0, 24.24.0          | ✅ Tested                                               |
| 3.16 – 3.20, 4.0 – 4.6 | –              | –                         | 🎯 Within the peer range, not tested                    |
| 3.0 – 3.14             | 3.14.1592      | 22.24.0                   | ❌ Rejected, verified                                   |
| ≥ 5                    | 5.0.0-alpha.0  | 22.24.0                   | ❌ Rejected as not tested yet, verified                 |

The module requires Node.js `^20.19.0 || >=22.12.0`; Node.js 20.18.3 is rejected (verified with Nuxt
3.15.4, whose own `engines` allow it). Tested: the Vite builder, `nuxi build` with Nitro's default
`node-server` preset, and `nuxi generate` with the `static` preset. Not covered: `nuxi dev` (unit tests
and manual checks only), other Nitro presets, the Webpack and Rspack builders, and Windows. See
[compatibility.md](compatibility.md) for every package.

**Nuxt 3.15.4 and unstorage.** With unstorage 1.17.6 (October 2026), prerendering in Nuxt 3.15.4
fails with `[unstorage] Invalid key: "/"`, also without Framework Shield, so `nuxi generate` fails in
the tested environment. The compatibility test pins unstorage 1.17.5 in its Nuxt 3.15.4 project only,
with which `nuxi generate` works; `nuxi build` is not affected. Framework Shield does not pin it.

### Compatibility tests

`pnpm test:compat:nuxt` (part of `pnpm test:compat`) packs `@framework-shield/core` and
`@framework-shield/nuxt` with `pnpm pack`, installs the tarballs and a pinned Nuxt into temporary
projects (two pages, `public/robots.txt`, the Vite builder), and runs the real `nuxi build`
(`node-server`) and `nuxi generate` (`static`) with each Node.js version. The evidence of what is
audited comes from the JSON reports, not from the terminal. The temporary projects are removed
afterwards, also on failure or interruption, and the run exits with code 1 when a check fails.

| Nuxt    | Node.js                   | Notes                                                      |
| ------- | ------------------------- | ---------------------------------------------------------- |
| 3.15.4  | 20.19.1, 22.24.0, 24.24.0 | unstorage pinned to 1.17.5 in the test project (see above) |
| 3.21.11 | 20.19.1, 22.24.0, 24.24.0 |                                                            |
| 4.7.1   | 22.24.0, 24.24.0          | Nuxt 4.7 does not support Node.js 20                       |

Each combination runs these checks with `nuxi build` and `nuxi generate`:

| Check                                 | Expected                                                                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resolution                            | The module and Core resolve inside the project, never the workspace, and Nuxt is the pinned version.                                                                                    |
| Public output scope                   | With `each: 1` budgets for HTML and scripts, the violations equal the `.html` and `.js` files in `.output/public`, prerendered pages included, and the report counts exactly its files. |
| Server output excluded                | Server-only source maps with `sourceMaps: 'forbid'` and `failOn: 'medium'`: the build passes.                                                                                           |
| Audit failure                         | A client source map: exit code 1, and the JSON report has `outcome.failBuild: true`.                                                                                                    |
| Report locations                      | `.output/r.json` and `public/r.json` are rejected before the build.                                                                                                                     |
| `audit: false`, `noPublicDir` (build) | Skipped; an existing report is kept.                                                                                                                                                    |

Rejections: Nuxt 3.14.1592 and Nuxt 5.0.0-alpha.0 (with the `nitro` release candidate it needs), on
Node.js 22.24.0, and Node.js 20.18.3 with Nuxt 3.15.4.

Requirements: registry access or a pnpm store with the Nuxt versions, and Node.js 20.18.3, 20.19.1,
22.24.0, and 24.24.0, from nvm or from `NODE_x_y_z` (paths of the binaries).

## Limitations

- Only the final public output is audited: not the server output, and not HTML rendered by the server
  at runtime.
- Compressed variants (`.gz`, `.br`) are audited like any other file: a file and its compressed
  variants all count toward budget totals, including `all.total`.
- When the client build or prerendering fails, nothing is audited and a previous JSON report stays,
  without a message.
- When the build fails, Nuxt 3 prints the stack trace of the error, which contains absolute paths;
  the messages of the module do not.
- Nuxt's client source maps contain absolute paths of the build machine; the audit reports how many,
  never the paths.
- Only the Vite builder and Nitro's default presets (`node-server`, `static`) are tested. Other
  presets resolve `publicDir` differently.
- `nuxi dev` is not part of the compatibility tests.
- With Nuxt 3.15.4 and unstorage 1.17.6, prerendering fails during `nuxi generate`, also without the
  module; the audit does not run then.
