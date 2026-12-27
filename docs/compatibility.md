# Compatibility

Framework Shield separates three compatibility layers. Do not mix them up.

## 1. Framework Shield development runtime

Used to develop, build, and test this repository.

| Component | Version                                  |
| --------- | ---------------------------------------- |
| Node.js   | `^22.22.3 \|\| >=24.15.0` (see `.nvmrc`) |
| pnpm      | `>=10.30.0`                              |

Rationale: Nuxt 4.7.x (`^22.22.3 || ^24.15.0 || >=26.0.0`) and Vitest 5
(`^22.12.0 || ^24.0.0 || >=26.0.0`) do not support Node 20.

## 2. Published packages

| Package                  | Minimum Node.js           | Notes                                                |
| ------------------------ | ------------------------- | ---------------------------------------------------- |
| `@framework-shield/core` | `>=14.18.0`               | Syntax target `node14.18`, no newer Node APIs.       |
| `@framework-shield/cli`  | `>=14.18.0`               | Legacy projects can run the CLI directly on Node 14. |
| `@framework-shield/vite` | `^20.19.0 \|\| >=22.12.0` | Runs inside the user's build process.                |
| `@framework-shield/nuxt` | `^20.19.0 \|\| >=22.12.0` | Runs inside the user's build process.                |

Rules for Core and CLI:

- Every runtime dependency must declare an `engines.node` range that includes `14.18.0`.
- Node APIs unavailable in Node 14.18 (e.g. `fetch`, `structuredClone`,
  `Array.prototype.at`, `Object.hasOwn`, `String.prototype.replaceAll`) are forbidden.
- A compatibility claim is only valid once `dist/` passes a smoke test on Node 14.

Module format: all packages are **ESM-only**, and `exports` uses the `default`
condition (not `import`).

| Consumer              | `import` / `import()` | `require()`                                |
| --------------------- | --------------------- | ------------------------------------------ |
| Node 14.18 – 20.18    | ✅                    | ❌ `ERR_REQUIRE_ESM`, use `await import()` |
| Node ^20.19 / >=22.12 | ✅                    | ✅ (require(esm) enabled without a flag)   |

The `default` condition is used because `require()` does not match the `import`
condition. With `default`, CommonJS consumers on Node ^20.19 / >=22.12 can still
use the adapters (e.g. a CommonJS `vite.config.js`).

Rules for adapters:

- Adapters check the Node.js, bundler, and framework versions at startup.
- Unsupported combinations produce a clear error message that points the user
  to the CLI.

## 3. Target projects (being audited)

Production artifacts are treated as static files. The Node.js version a project
uses to build has no effect on the CLI.

Framework Shield **never** silently changes the user's `build.target`, output
syntax level, or runtime requirements. Files that cannot be optimized without
raising the syntax level are skipped and reported.

### `engines.node` reference from the npm registry

Declared by the maintainers, **not** the result of our own testing.

| Version          | `engines.node`                                                  |
| ---------------- | --------------------------------------------------------------- |
| Vite 2.x         | `>=12.2.0`                                                      |
| Vite 3.x – 4.x   | `^14.18.0 \|\| >=16.0.0`                                        |
| Vite 5.x         | `^18.0.0 \|\| >=20.0.0`                                         |
| Vite 6.x         | `^18.0.0 \|\| ^20.0.0 \|\| >=22.0.0`                            |
| Vite 7.x         | `^20.19.0 \|\| >=22.12.0`                                       |
| Vite 8.x         | `^20.19.0 \|\| >=22.12.0`                                       |
| Nuxt 3.0.x       | `^14.16.0 \|\| ^16.10.0 \|\| ^17.0.0 \|\| ^18.0.0 \|\| ^19.0.0` |
| Nuxt 3.8 – 3.14  | `^14.18.0 \|\| >=16.10.0`                                       |
| Nuxt 3.15 – 3.17 | `^18.x \|\| ^20.9.0 \|\| >=22.0.0` (varies per minor)           |
| Nuxt 3.18+ / 4.0 | `^20.19.0 \|\| >=22.12.0`                                       |
| Nuxt 4.7.x       | `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0`                          |

## Compatibility targets

Peer ranges in `package.json` are **targets**, not support claims.

| Status          | Meaning                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🎯 Target       | Within the peer range, has not passed integration tests. Must not be claimed as supported.                                                                                                        |
| ✅ Tested       | Passes the compatibility tests with the exact versions recorded in the tested combinations table below. The tests run locally (`pnpm test:compat`) until a release workflow runs them (Phase 10). |
| ❌ Out of scope | Not supported by the adapter, which rejects it with an error. Use the CLI where relevant.                                                                                                         |

Release rule: before publishing (Phase 10), peer ranges are narrowed to the
majors that have reached ✅.

**Vue:** Vue 3 only. Vue 2 is out of scope.

### Vite adapter (`@framework-shield/vite`)

| Vite  | Tested version | Node.js tested   | Status                                                                    |
| ----- | -------------- | ---------------- | ------------------------------------------------------------------------- |
| 5.x   | 5.4.21         | 20.19.1, 22.24.0 | ✅ Tested                                                                 |
| 6.x   | 6.4.6          | 20.19.1, 22.24.0 | ✅ Tested                                                                 |
| 7.x   | 7.3.8          | 20.19.1, 22.24.0 | ✅ Tested                                                                 |
| 8.x   | 8.4.4          | 20.19.1, 22.24.0 | ✅ Tested                                                                 |
| 4.x   | 4.5.14         | 20.19.1, 22.24.0 | ❌ Rejected with an error pointing to the CLI, verified with a real build |
| ≤ 3.x | –              | –                | ❌ Rejected; verified by unit tests only                                  |
| ≥ 9.x | –              | –                | ❌ Rejected as not tested yet; verified by unit tests only                |

The adapter requires Node `^20.19.0 || >=22.12.0`. Vite 5 and 6 themselves run on Node 18; Vite 5/6
projects on Node 18 use the CLI.

Not tested: other releases of Vite 5 to 8 than the versions above (expected to work, not verified),
Node.js versions other than 20.19.1 and 22.24.0 (Node 24 included), and Windows. The scenarios and
known limitations are listed in [vite.md](vite.md#compatibility-tests).

### Nuxt adapter (`@framework-shield/nuxt`)

Peer range: `nuxt ^3.15.0 || ^4.0.0`. The module also checks the version of the running Nuxt
(`nuxt._version`) when Nuxt sets it up, so it does not rely on peer dependency warnings.

| Nuxt                   | Tested version | Node.js tested            | Status                                                               |
| ---------------------- | -------------- | ------------------------- | -------------------------------------------------------------------- |
| 3.15.x                 | 3.15.4         | 20.19.1, 22.24.0, 24.24.0 | ✅ Tested (`generate` with unstorage 1.17.5, see below)              |
| 3.21.x                 | 3.21.11        | 20.19.1, 22.24.0, 24.24.0 | ✅ Tested                                                            |
| 4.7.x                  | 4.7.1          | 22.24.0, 24.24.0          | ✅ Tested (Nuxt 4.7 requires `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0`) |
| 3.16 – 3.20, 4.0 – 4.6 | –              | –                         | 🎯 Within the peer range, not tested                                 |
| 3.0 – 3.14             | 3.14.1592      | 22.24.0                   | ❌ Rejected with an error pointing to the CLI, verified              |
| ≥ 5                    | 5.0.0-alpha.0  | 22.24.0                   | ❌ Rejected as not tested yet, verified                              |

The module requires Node `^20.19.0 || >=22.12.0`; Node 20.18.3 is rejected (verified with Nuxt 3.15.4,
whose own `engines` allow it).

Scope of the tests: the Vite builder, `nuxi build` with Nitro's default `node-server` preset, and
`nuxi generate` with the `static` preset. Not covered: `nuxt dev` (covered by unit tests and manual
checks only), other Nitro presets, the Webpack and Rspack builders, and Windows.

**Nuxt 3.15.4 and unstorage.** With unstorage 1.17.6 (October 2026), prerendering in Nuxt 3.15.4
fails with `[unstorage] Invalid key: "/"`, also without Framework Shield, so `nuxi generate` fails.
The compatibility test therefore pins unstorage 1.17.5 in its Nuxt 3.15.4 project only; `nuxi build`
is not affected. Nuxt 3.21.11 and 4.7.1 are tested with unstorage 1.17.6.

The scenarios are listed in [nuxt.md](nuxt.md#compatibility-tests).

### CLI (`@framework-shield/cli`)

| Aspect                  | Scope                                                      | Status                                         |
| ----------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| Node.js running the CLI | `>=14.18.0`                                                | ✅ 14.18.0, 16.20.2, 20.19.1, 22.24.0, 24.24.0 |
| Audited artifacts       | Vue 3 builds from Vite 2–8, Nuxt 3–4, and Vue 3 standalone | ✅ The 16 outputs below                        |

`pnpm test:compat:cli` (`tests/compat/cli.mjs`) packs Core and the CLI with `pnpm pack`, installs
the tarballs into a temporary project, and runs the built bin with each Node.js binary above against
16 build outputs:

| Outputs | Source                                                                                                                                     | Built with                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| 9       | The Phase 3 fingerprint fixtures ([below](#fingerprint-fixture-versions)), audited as copies                                               | Committed (Vite 8.4.4, Nuxt 4, Vue 3.5 standalone) |
| 6       | Vite 2.9.18, 3.2.11, and 4.5.14 projects (Vue 3.5.47, `@vitejs/plugin-vue` 2.3.4, 3.2.0, 4.6.2), each built with and without `--sourcemap` | Node.js 16.20.2, during the run                    |
| 1       | `.output/public` of a Nuxt 3.14.1592 project after `nuxi generate` (Vite 5.4.21, Nitro 2.14.0)                                             | Node.js 20.19.1, during the run                    |

For every output and every Node.js version, the test checks that:

- the exit code with the default configuration is the expected one: `0` for all 16 outputs, because
  none has a critical finding (the highest is medium);
- the JSON report is identical to the one on Node.js 22.24.0 once `timings.*.durationMs` is removed,
  and nothing else is removed (`timings.generatedAt` and the analyzer IDs are compared);
- a `framework-shield.config.mjs` (`failOn: 'never'`, `report.json`) is imported by that Node.js
  binary, writes its report, and gives the same findings;
- the output directory is byte for byte unchanged (a SHA-256 over paths, link targets, and contents).

The 7 outputs with a medium finding (production devtools, a Vue development build, and the
source-map references of the `sourcemap` and `sourcemap-inline` fixtures and the 3 legacy
`-sourcemap` builds) are also audited with a `framework-shield.config.json` that sets
`failOn: 'medium'`. On every Node.js version each exits `1`, writes its JSON report with
`outcome.failBuild: true` and the same findings as the default run, leaves the output unchanged, and
gives the same report as on Node.js 22.24.0. The test also checks that exactly these 7 outputs have a
medium finding.

Each Node.js version also checks `--version`, `--help`, and that a report path inside the audited
directory and an invalid `.json` configuration exit `2` without absolute paths.

**What this does not claim.** The CLI audits files on disk. Passing here means the CLI handles these
16 outputs on these Node.js versions; it does not test Vite 5–8, Nuxt 3.15+, or any other bundler or
framework version, and outputs from other versions may contain artifacts the analyzers have not seen.
The Vite 5–8 coverage in the fixtures is limited to the Vite 8.4.4 builds they were made with.

**Node.js 14 on macOS arm64.** Node.js 14 has no arm64 build for macOS; the tested 14.18.0 is the
x64 binary, run through Rosetta. The CLI and Core have no native dependencies. The legacy Vite
projects are therefore built with Node.js 16.20.2, whose esbuild runs natively.

**Nuxt 3.14.1592 and unstorage.** As with Nuxt 3.15.4 above, `nuxi generate` fails with unstorage
1.17.6 (`[unstorage] Invalid key: "/"`), so the test pins unstorage 1.17.5 in that project only.

Not covered: Windows, Node.js 18, and pages rendered by a server at runtime. `optimize` and `report`
commands are not part of the CLI.

## Tested combinations

Filled in as integration tests are added (Phases 5, 6, 7, and 8). Run on macOS.

| Framework Shield | Package                  | Node.js                                     | Framework / bundler                                    | Status                |
| ---------------- | ------------------------ | ------------------------------------------- | ------------------------------------------------------ | --------------------- |
| 0.1.0            | `@framework-shield/vite` | 20.19.1, 22.24.0                            | Vite 5.4.21                                            | ✅ Tested             |
| 0.1.0            | `@framework-shield/vite` | 20.19.1, 22.24.0                            | Vite 6.4.6                                             | ✅ Tested             |
| 0.1.0            | `@framework-shield/vite` | 20.19.1, 22.24.0                            | Vite 7.3.8                                             | ✅ Tested             |
| 0.1.0            | `@framework-shield/vite` | 20.19.1, 22.24.0                            | Vite 8.4.4                                             | ✅ Tested             |
| 0.1.0            | `@framework-shield/vite` | 20.19.1, 22.24.0                            | Vite 4.5.14                                            | ❌ Rejected           |
| 0.1.0            | `@framework-shield/nuxt` | 20.19.1, 22.24.0, 24.24.0                   | Nuxt 3.15.4 (Vite builder)                             | ✅ Tested             |
| 0.1.0            | `@framework-shield/nuxt` | 20.19.1, 22.24.0, 24.24.0                   | Nuxt 3.21.11 (Vite builder)                            | ✅ Tested             |
| 0.1.0            | `@framework-shield/nuxt` | 22.24.0, 24.24.0                            | Nuxt 4.7.1 (Vite builder)                              | ✅ Tested             |
| 0.1.0            | `@framework-shield/nuxt` | 22.24.0                                     | Nuxt 3.14.1592, 5.0.0-alpha.0                          | ❌ Rejected           |
| 0.1.0            | `@framework-shield/nuxt` | 20.18.3                                     | Nuxt 3.15.4                                            | ❌ Rejected (Node.js) |
| 0.1.0            | `@framework-shield/cli`  | 14.18.0, 16.20.2, 20.19.1, 22.24.0, 24.24.0 | 16 build outputs (see [CLI](#cli-framework-shieldcli)) | ✅ Tested             |

## Fingerprint fixture versions

Fingerprint signatures are verified against committed production builds, not against version
ranges. A signature verified on these exact versions says nothing about other versions until they
have their own fixtures. This is separate from the adapter compatibility above: a fixture is a test
target, not a support claim.

| Fixture          | Build                                 | Verified versions                                  |
| ---------------- | ------------------------------------- | -------------------------------------------------- |
| `vue-standalone` | `vue.global.prod.js`, no bundler      | Vue 3.5.47                                         |
| `vite-spa`       | Vite production build                 | Vue 3.5.47, Vite 8.4.4, `@vitejs/plugin-vue` 6.1.1 |
| `nuxt-ssr`       | `nuxt build`, plus captured responses | Nuxt 4.7.1, Vue 3.5.47                             |
| `nuxt-generate`  | `nuxt generate`                       | Nuxt 4.7.1, Vue 3.5.47                             |

Phase 4 variants (`vite-spa-sourcemap`, `vite-spa-sourcemap-hidden`, `vite-spa-prod-devtools`,
`vue-standalone-dev`) use the same versions; see [fixtures.md](fixtures.md#phase-4-variants).

Not verified yet: Vue < 3.5.47, Vite 5–7, Nuxt 3, and any other build configuration. Nuxt 3 and
Vite 5–7 fixtures are planned for Phase 8. The full dependency versions of each fixture are in its
`manifest.json`; see [fixtures.md](fixtures.md).
