# Nuxt module

> **In development (Phase 6).** The module audits the final public output of `nuxt build` and
> `nuxt generate` and can write a JSON report. It is tested with Nuxt 3.15.4, 3.21.11, and 4.7.1
> ([compatibility tests](#compatibility-tests)). Not published to npm.

```ts
export default defineNuxtConfig({
  modules: ['@framework-shield/nuxt'],
  frameworkShield: {
    sourceMaps: 'forbid',
    failOn: 'high',
    report: { json: 'reports/framework-shield.json' },
  },
})
```

## Module

A plain Nuxt module function, without `@nuxt/kit`: Nuxt reads its metadata through `getMeta()`
(`name: '@framework-shield/nuxt'`, `configKey: 'frameworkShield'`), and the module reads
`nuxt.options.frameworkShield` itself. The options are the Framework Shield configuration
([configuration.md](configuration.md)), validated by Core when Nuxt sets the module up. Options passed
in `modules` (`[['@framework-shield/nuxt', { … }]]`) are rejected, so they are never ignored silently.

When Nuxt sets the module up, it checks Node.js (`^20.19.0 || >=22.12.0`) and the running Nuxt
version (`nuxt._version`): Nuxt 3.15+ and 4 are accepted, 3.0 to 3.14 are rejected with an error
pointing to the CLI, and Nuxt 5 is rejected as not tested yet.

## What is audited

The final public output of Nitro: `nitro.options.output.publicDir`, as resolved (`.output/public`
by default, but never assumed). It holds what is deployed to browsers: the client JavaScript and CSS,
the files of `public/`, prerendered HTML, and compressed variants.

Not audited: the server output (`.output/server`), the intermediate client build
(`.nuxt/dist/client`), and HTML rendered by the server at runtime, which is not a build artifact.

Every audit runs Core's default analyzers (`createDefaultAnalyzerRegistry()`), the same as the Vite
plugin, each with its default `required`: framework fingerprints and metadata comments are optional;
source maps, development artifacts, and budgets are required.

## When the audit runs

The module audits at Nitro's `compiled` hook, registered through Nuxt's `nitro:init` hook. It was
chosen from the order and the content of the hooks, observed with Nuxt 3.15.4, 3.21.11, and 4.7.1
(nitropack 2.14.0), in a project with `public/robots.txt` and two pages:

| Hook                                             | `nuxt build` | With a prerendered route | `nuxt generate`       |
| ------------------------------------------------ | ------------ | ------------------------ | --------------------- |
| `nitro:init`, `build:done`, `nitro:build:before` | empty        | empty                    | empty                 |
| `prerender:done`                                 | –            | prerendered HTML only    | prerendered HTML only |
| `nitro:build:public-assets`                      | complete     | complete                 | complete              |
| `compiled`                                       | complete     | complete                 | complete              |

Nitro prerenders before it copies the public assets, so `prerender:done` sees no JavaScript and no
`public/` files. At `compiled`, the public output is complete, compressed variants included
(`nitro.compressPublicAssets`), and the server output is written. An error thrown there ends
`nuxt build` and `nuxt generate` with exit code 1 and shows its message.

The module was checked with real builds of these versions, with the packed packages:

| Check                                                               | Result                                      |
| ------------------------------------------------------------------- | ------------------------------------------- |
| Server source maps only, `sourceMaps: 'forbid'`, `failOn: 'medium'` | Passes: `.output/server` is not audited     |
| Client source maps too (control)                                    | Fails: the public maps are audited          |
| HTML budget `each: 1`, `failOn: 'medium'`, without prerendering     | 1 finding (scripts)                         |
| The same with a prerendered route                                   | 2 findings: the prerendered HTML is audited |
| `nuxt generate` (3.21.11, 4.7.1)                                    | Audited; a failing audit exits with code 1  |
| `nuxt dev`                                                          | Serves pages; the module prints nothing     |

## Skipped builds

| Condition                                                  | Behavior                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `nuxt dev`                                                 | No hook is registered.                                                                      |
| `nuxi prepare`, `nuxi typecheck` (`nuxt.options._prepare`) | No hook is registered.                                                                      |
| `frameworkShield: false`                                   | The module does nothing, not even validation. Nuxt 4 does not call the module; Nuxt 3 does. |
| `audit: false`                                             | A skip message; no analyzer runs, and no report is created.                                 |
| `nitro.noPublicDir: true`                                  | A skip message: there is no public output to audit. The build does not fail.                |
| The client build or prerendering fails                     | Nitro never reaches `compiled`: nothing is audited, and the original error is kept.         |

The module runs at most once per Nuxt instance, even when it is registered twice.

## When the build fails

The module prints the text summary, then throws `[framework-shield] Build failed: <reasons>` when
`report.outcome.failBuild` is `true`. The reasons are the report's. The module has no failure logic of
its own. A public directory that should exist but cannot be read also fails the build, naming the path
relative to the Nitro root and the error code, never the absolute path.

With `optimize: true`, the module warns at `nitro:init`, in builds only: there is no built-in
optimizer, so nothing is optimized or modified.

## JSON report

`report: { json: 'reports/framework-shield.json' }` under `frameworkShield` writes the report,
`formatJsonReport` of [report schema v1](reporting.md), to that path, resolved against
`nuxt.options.rootDir`. It is opt-in. `report` is read by the module only: it is removed before Core
validates the rest, and its validation messages are the same as the Vite plugin's.

| Rule                | Behavior                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forbidden locations | The whole Nitro output directory (`nitro.options.output.dir`, `.output` by default: public, server, and `nitro.json`), and every directory Nitro copies into the public output (`nitro.options.publicAssets`): Nuxt's `public/` and its generated assets. |
| When checked        | At `nitro:init`, before the build: a forbidden path fails it with exit code 1, before `.output` is written. Again at `compiled`, right before writing, in case another module changed the directories.                                                    |
| Path checks         | Core's `isPathInside`: by path segments, and with symlinks resolved, so `.output-reports/` is allowed and a link into `.output` is not. Nuxt 3 keeps `dir.public` relative to the source directory and Nuxt 4 resolves it; both are covered.              |
| Writing             | Core's `writeReportFile`: parent directories created, a temporary file renamed onto the report, the temporary file removed on failure.                                                                                                                    |
| Order               | After the summary and before the build fails, so a failed audit still leaves its report.                                                                                                                                                                  |
| Write failure       | Fails the build, naming the path relative to the root and the error code. It is a module failure: `report.outcome` is not changed. When the audit fails too, its reasons come first.                                                                      |
| Skipped audits      | With `audit: false` or `noPublicDir`, nothing is written or deleted, and the skip message ends with `The JSON report was not updated.`                                                                                                                    |
| Failed builds       | When the client build or prerendering fails, Nitro never reaches `compiled`: the previous report stays as it was, and no message says so.                                                                                                                 |

Checked with real builds of Nuxt 3.15.4, 3.21.11, and 4.7.1, with the packed packages: the report is
written for `nuxt build` and `nuxt generate`, and before a failing audit fails the build; paths in
`.output` (including `.output/nitro.json`) and in `public/` are rejected before the build; a report
that cannot be written fails the build; `audit: false` and a failed prerender keep the previous
report.

## Logging

The module prints through a logger derived from Nitro's, `nitro.logger.create({ level:
nuxt.options.logLevel })`: the summary and the skip messages as `info`, the `optimize` warning as
`warn`. Nuxt 4 sets Nitro's own logger to warnings only during builds (`logLevel: 1` for Nitro in
`@nuxt/nitro-server` 4.7.1; Nuxt 3 keeps 3), which would hide the summary. The derived logger
follows the Nuxt log level instead and does not change Nitro's logger:

| `logLevel` (Nuxt) | Summary and skip messages | `optimize` warning | A failing audit                |
| ----------------- | ------------------------- | ------------------ | ------------------------------ |
| `info` (default)  | shown                     | shown              | fails the build, message shown |
| `verbose`         | shown                     | shown              | fails the build, message shown |
| `silent`          | hidden                    | hidden             | fails the build, message shown |

Checked with real builds of Nuxt 3.15.4, 3.21.11, and 4.7.1 (consola 3.4.2). The failure is thrown,
not logged, so it does not depend on the log level.

## Compatibility tests

`pnpm test:compat:nuxt` (part of `pnpm test:compat`) packs `@framework-shield/core` and
`@framework-shield/nuxt` with `pnpm pack`, installs the tarballs and a pinned Nuxt into temporary
projects (two pages, `public/robots.txt`, the Vite builder), and runs the real `nuxi build`
(`node-server`) and `nuxi generate` (`static`) with each Node.js version. The evidence of what is
audited comes from the JSON reports, not from the terminal. The temporary projects are removed
afterwards, also on failure or interruption, and the run exits with code 1 when a check fails.

| Nuxt    | Node.js                   | Notes                                                      |
| ------- | ------------------------- | ---------------------------------------------------------- |
| 3.15.4  | 20.19.1, 22.24.0, 24.24.0 | unstorage pinned to 1.17.5 in the test project (see below) |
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
Node.js 22.24.0, and Node.js 20.18.3 with Nuxt 3.15.4, whose own `engines` allow it.

**Nuxt 3.15.4 and unstorage.** With unstorage 1.17.6, prerendering in Nuxt 3.15.4 fails with
`[unstorage] Invalid key: "/"`, also without Framework Shield. The test project pins unstorage 1.17.5,
with which `nuxi generate` works; the pin is not part of Framework Shield.

Requirements: registry access or a pnpm store with the Nuxt versions, and Node.js 20.18.3, 20.19.1,
22.24.0, and 24.24.0, from nvm or from `NODE_x_y_z` (paths of the binaries).

Not covered: `nuxt dev` (unit tests and manual checks only), other Nitro presets, the Webpack and
Rspack builders, and Windows.

## Limitations

- Compressed variants (`.gz`, `.br`) are deployed artifacts and are audited like any other file: a
  file and its compressed variants all count toward budget totals, including `all.total`.
- When the build fails, Nuxt 3 prints the stack trace of the error, which contains absolute paths;
  the messages of the module do not.
- Only Nitro's default presets are observed: `node-server` for `nuxt build` and `static` for
  `nuxt generate`. Other presets resolve `publicDir` differently and are not tested. Only the Vite
  builder is tested.
- With Nuxt 3.15.4 and today's dependency versions, prerendering fails during `nuxt generate`, also
  without the module; the audit does not run then.
