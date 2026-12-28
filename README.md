# Framework Shield

A toolkit for optimizing, auditing, and hardening production builds of Vue 3 frontend applications.

> **Status: early development (Phase 9 — Reporting).** See [Roadmap](#roadmap).
> The Vite plugin, the Nuxt module, and the CLI's `audit` command are usable for local development
> and testing. The CLI only audits; `optimize` and `report` commands are not part of its scope.
> Packages are not published to npm.

## Goals

Framework Shield is built around four pillars:

| Pillar                            | Scope                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Performance Optimization**      | Bundle size analysis (raw, gzip, Brotli), performance budget enforcement, minification potential measurement, and build artifact analysis. |
| **Production Hardening**          | Detecting development-only artifacts, enabled devtools, exposed source maps, and sensitive information in bundles.                         |
| **Privacy & Fingerprint Control** | Analyzing framework fingerprints (runtime signatures, global identifiers, DOM patterns, metadata) and recommending safe mitigations.       |
| **Build Quality Assurance**       | Build analysis, dependency auditing, regression testing, build comparison, and deployment readiness checks.                                |

Framework Shield does not include built-in JavaScript or CSS optimizers. Optimization is only
performed when callers explicitly register their own optimizers. Built-in optimizers were not
implemented because measurements did not demonstrate sufficient benefits in the tested production
fixtures (see [docs/measurements.md](docs/measurements.md#decision-phase-4-step-5)).

What Framework Shield is **not**:

- A way to make a framework undetectable. The goal is to reduce unnecessary fingerprints, not to hide the framework completely.
- A tool that blindly strips runtime signatures. An application must never break just to evade framework detectors.
- A replacement for security practices. Minification is not security.
- Something that silently changes your `build.target` or runtime requirements.

## Packages

| Package                                   | Purpose                                                                           | Node.js                   |
| ----------------------------------------- | --------------------------------------------------------------------------------- | ------------------------- |
| [`@framework-shield/core`](packages/core) | Analysis, optimization, and reporting engine. Independent of Vue, Vite, and Nuxt. | `>=14.18.0`               |
| [`@framework-shield/cli`](packages/cli)   | Audits build output directories, including from legacy projects.                  | `>=14.18.0`               |
| [`@framework-shield/vite`](packages/vite) | Vite plugin.                                                                      | `^20.19.0 \|\| >=22.12.0` |
| [`@framework-shield/nuxt`](packages/nuxt) | Nuxt module.                                                                      | `^20.19.0 \|\| >=22.12.0` |

All packages are published as ESM-only.

## Compatibility

- **Vue:** Vue 3.
- **Vite adapter:** tested with Vite 5.4.21, 6.4.6, 7.3.8, and 8.4.4 on Node.js 20.19.1 and 22.24.0,
  with the packed packages and the real Vite CLI (`pnpm test:compat:vite`). Vite 4.5.14 is rejected with
  an error pointing to the CLI. Other releases, Node.js versions, and Windows are not tested yet.
- **Nuxt adapter:** tested with Nuxt 3.15.4, 3.21.11, and 4.7.1 (Vite builder, `nuxi build` and
  `nuxi generate`) on Node.js 20.19.1 (Nuxt 3), 22.24.0, and 24.24.0. Nuxt 3.14 and older and Nuxt 5
  are rejected. Other Nuxt releases, Nitro presets, and builders are not tested.
- **Legacy projects:** Node.js 14, Vite 2–4, and Nuxt ≤ 3.14 can be audited with the CLI, which reads
  build artifacts, so projects do not need to upgrade Node.js first.

See [docs/compatibility.md](docs/compatibility.md) for details, including per-version test status.

## Usage

### Vite (available)

> Not published to npm yet: usable for local development and testing only.

<!-- example-file: vite.config.mjs -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [frameworkShield()],
})
```

`vite build` audits the client output and fails according to `failOn`. Options, recipes (CI gating
with a JSON report, source map policies, budgets, SSR), and every message are explained in
[docs/vite.md](docs/vite.md); runnable configurations are in [examples/vite](examples/vite). The
configuration shape is shared with Core: see [docs/configuration.md](docs/configuration.md).

### Nuxt (available)

> Not published to npm yet: usable for local development and testing only.

<!-- example-build: exit=0; check=summary -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],

  frameworkShield: {
    audit: true,
    sourceMaps: 'forbid',
    failOn: 'high',
  },
})
```

`nuxi build` and `nuxi generate` audit the final public output once Nitro has written it, and fail
according to `failOn`. Tested with Nuxt 3.15.4, 3.21.11, and 4.7.1 and the Vite builder; options,
recipes, and every message are explained in [docs/nuxt.md](docs/nuxt.md), and the example project is
[examples/nuxt](examples/nuxt).

### CLI (available)

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist
npx framework-shield audit ./dist --report-json ./reports/framework-shield.json
npx framework-shield audit ./dist --config ./ci/framework-shield.config.json
```

Pass the deployed directory: `dist` for Vite, `.output/public` after `nuxi generate`. Configuration
is read from `--config`, or from `framework-shield.config.json` or `.mjs` in the current directory.
Options, recipes, and every message are explained in [docs/cli.md](docs/cli.md), and the example
project is [examples/cli](examples/cli).

`audit` prints the same text summary as the adapters and exits `0` when the report passes, `1` when
it fails or the JSON report cannot be written, `2` for invalid usage, configuration, or directory,
and `3` on an unexpected error. The report path must be outside the audited directory. Only files
on disk are audited; pages rendered by a server are not. Optimizing the output and a `report`
command are not part of the CLI's scope: it only audits and never changes the build output.

## Development

### Prerequisites

- Node.js `^22.22.3 || >=24.15.0` (see `.nvmrc`)
- pnpm `>=10.30.0`

### Setup

```bash
git clone https://github.com/rizuki4658/framework-shield.git
cd framework-shield
nvm use
pnpm install
```

### Scripts

| Command                 | Description                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `pnpm build`            | Remove stale output, then build all packages.                                         |
| `pnpm dev`              | Rebuild all packages in watch mode.                                                   |
| `pnpm clean`            | Remove all build output.                                                              |
| `pnpm typecheck`        | Typecheck all packages and tests.                                                     |
| `pnpm lint`             | Lint all packages and tests.                                                          |
| `pnpm test`             | Build the packages, then run the unit and integration tests.                          |
| `pnpm test:compat`      | Run both compatibility matrices below (registry access or pnpm store required).       |
| `pnpm test:compat:vite` | Test the packed packages against real Vite 4–8 installs on Node.js 20 and 22.         |
| `pnpm test:compat:nuxt` | Test the packed packages against real Nuxt 3.14–5 installs on Node.js 20, 22, and 24. |
| `pnpm format`           | Format all files with Prettier.                                                       |
| `pnpm format:check`     | Check formatting without writing changes.                                             |
| `pnpm fixtures:update`  | Rebuild the playgrounds and regenerate the fingerprint fixtures.                      |
| `pnpm evidence:verify`  | Check the source evidence of the fingerprint catalog against GitHub.                  |
| `pnpm measure:baseline` | Measure candidate minifiers on the fixtures and write `measurements/`.                |
| `pnpm measure:check`    | Recompute the measurement and compare it with `measurements/baseline.json`.           |

### Runtime smoke test

`@framework-shield/core` and `@framework-shield/cli` must run on Node.js 14.18+. Vitest and pnpm
do not run on Node.js 14, so this check is a plain script that runs the built packages directly:

```bash
pnpm build
nvm exec 14 node tests/smoke/runtime.mjs
```

### Repository structure

```
framework-shield/
├── packages/
│   ├── core/          # @framework-shield/core
│   ├── cli/           # @framework-shield/cli
│   ├── vite/          # @framework-shield/vite
│   └── nuxt/          # @framework-shield/nuxt
├── playground/        # Vue standalone, Vite, and Nuxt projects that produce the fixtures
├── examples/vite/     # Runnable Vite plugin configurations, built by the tests
├── examples/nuxt/     # Runnable Nuxt module configurations, built by the tests
├── examples/cli/      # CLI configurations and a hand-written output, run by the tests
├── tests/             # Unit, integration, fingerprint, and smoke tests
├── tools/measure/     # Private measurement tooling (never published)
├── measurements/      # Committed measurement results
└── docs/              # Technical documentation
```

## Roadmap

| Phase | Scope                                                               | Status  |
| ----- | ------------------------------------------------------------------- | ------- |
| 1     | Foundation: monorepo, TypeScript, package config, lint, test, build | ✅ Done |
| 2     | Core Engine                                                         | ✅ Done |
| 3     | Fingerprint Detection                                               | ✅ Done |
| 4     | Optimization Engine, development artifact and source map auditing   | ✅ Done |
| 5     | Vite Adapter                                                        | ✅ Done |
| 6     | Nuxt Adapter                                                        | ✅ Done |
| 7     | Standalone CLI                                                      | ✅ Done |
| 8     | Quality Assurance                                                   | ✅ Done |
| 9     | Reporting                                                           | ⏳      |
| 10    | Release                                                             | ⏳      |

### Phase 2 — Core Engine

| Step | Scope                                                                          | Status  |
| ---- | ------------------------------------------------------------------------------ | ------- |
| 1    | Shared types: severity, confidence, findings, evidence, redaction              | ✅ Done |
| 2    | Shared configuration: options, defaults, JSON Schema, validation               | ✅ Done |
| 3    | Build context: build artifacts, build metadata, file access                    | ✅ Done |
| 4    | Analyzer interfaces: analyzer contract, rule registry, runner                  | ✅ Done |
| 5    | Fingerprint analyzer: signature engine ([docs](docs/fingerprint.md))           | ✅ Done |
| 6    | Optimization pipeline: engine, disk writer ([docs](docs/optimization.md))      | ✅ Done |
| 7    | Reporting engine: report model, JSON, text summary ([docs](docs/reporting.md)) | ✅ Done |

### Phase 3 — Fingerprint Detection

Every signature needs source evidence and build evidence from a committed production fixture; see
[docs/fixtures.md](docs/fixtures.md).

| Step | Scope                                                                            | Status  |
| ---- | -------------------------------------------------------------------------------- | ------- |
| 1    | Playgrounds and production fixtures ([docs](docs/fixtures.md))                   | ✅ Done |
| 2    | Bundle and global identifier signatures ([docs](docs/signatures.md))             | ✅ Done |
| 3    | Static HTML analysis ([docs](docs/signatures.md))                                | ✅ Done |
| 4    | Source map integration: baseline and contract ([docs](docs/source-maps.md))      | ✅ Done |
| 5    | Classification and risk assessment ([docs](docs/signatures.md))                  | ✅ Done |
| 6    | Default catalog and public API ([docs](docs/signatures.md#usage-phase-3-step-6)) | ✅ Done |

### Phase 4 — Optimization Engine and Production Hardening

Measure first, then optimize: an optimizer is built only when measurements on the fixtures show a
meaningful gain; see [docs/measurements.md](docs/measurements.md).

| Step | Scope                                                                                                                | Status  |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ------- |
| 1    | Fixture variants and baseline measurement ([docs](docs/measurements.md))                                             | ✅ Done |
| 2    | Source map analyzer and `sourceMaps` enforcement ([docs](docs/source-maps.md))                                       | ✅ Done |
| 3    | Development artifact auditing ([docs](docs/development-artifacts.md))                                                | ✅ Done |
| 4    | Bundle analysis and performance budgets ([docs](docs/budgets.md))                                                    | ✅ Done |
| 5    | JavaScript and CSS optimizers: none built, no measurable gain ([docs](docs/measurements.md#decision-phase-4-step-5)) | ✅ Done |
| 6    | Safe metadata handling, audit only ([docs](docs/metadata.md))                                                        | ✅ Done |

Image and other binary asset optimization is out of scope: it belongs in the project's build
pipeline, and Framework Shield does not optimize those assets.

### Phase 5 — Vite Adapter

| Step | Scope                                                     | Status  |
| ---- | --------------------------------------------------------- | ------- |
| 1    | Plugin contract and version checks ([docs](docs/vite.md)) | ✅ Done |
| 2    | Build lifecycle integration: audit of the client output   | ✅ Done |
| 3    | JSON report output, never inside the deployed output      | ✅ Done |
| 4    | Compatibility tests on Vite 5, 6, 7, and 8                | ✅ Done |
| 5    | Documentation and examples                                | ✅ Done |

### Phase 6 — Nuxt Adapter

| Step | Scope                                                                                                | Status  |
| ---- | ---------------------------------------------------------------------------------------------------- | ------- |
| 1    | Module contract and version checks                                                                   | ✅ Done |
| 2    | Audit of the final Nitro public output after `nuxt build` and `nuxt generate` ([docs](docs/nuxt.md)) | ✅ Done |
| 3    | JSON report, with shared Core report writing and path checks                                         | ✅ Done |
| 4    | Compatibility tests with packed packages on Nuxt 3 and 4                                             | ✅ Done |
| 5    | Documentation and examples                                                                           | ✅ Done |

### Phase 7 — Standalone CLI

The CLI has one command, `audit <directory>`. `optimize` and `report` commands are not part of the
CLI's scope.

| Step | Scope                                                                                                      | Status  |
| ---- | ---------------------------------------------------------------------------------------------------------- | ------- |
| 1    | CLI shell: argument parsing, `--help`/`--version`, usage errors, and exit codes                            | ✅ Done |
| 2    | `audit <directory>`: Core audit wiring, text summary, JSON report output, path safety, and automated tests | ✅ Done |
| 3    | Configuration files: `framework-shield.config.json` / `.mjs` and `--config`                                | ✅ Done |
| 4    | Compatibility tests with packed packages on Node.js 14.18–24 and on Vite 2–4 and Nuxt 3.14 build output    | ✅ Done |
| 5    | Documentation and examples                                                                                 | ✅ Done |

### Phase 8 — Quality Assurance

Evidence about the existing packages; no report schema changes, product features, or optimizers.
Results are recorded in [docs/quality.md](docs/quality.md).

| Step | Scope                                                                                                                                                                       | Status  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1    | Coverage baseline (`pnpm test:coverage`), without thresholds ([docs](docs/quality.md#coverage-baseline-phase-8-step-1))                                                     | ✅ Done |
| 2    | Golden reports of the fixtures, with a reviewed update script ([docs](docs/quality.md#golden-reports-phase-8-step-2))                                                       | ✅ Done |
| 3    | Security regression suite: hostile build directories, malformed inputs, privacy checks, dependency audit ([docs](docs/quality.md#security-regression-suite-phase-8-step-3)) | ✅ Done |
| 4    | Build comparison: example output with and without the adapters ([docs](docs/quality.md#build-comparison-phase-8-step-4))                                                    | ✅ Done |
| 5    | Performance benchmarks, informational ([docs](docs/quality.md#performance-benchmarks-phase-8-step-5))                                                                       | ✅ Done |
| 6    | CI integration, GitHub Actions ([docs](docs/quality.md#continuous-integration-phase-8-step-6))                                                                              | ✅ Done |

### Phase 9 — Reporting

Reports for the existing audit: no new analyzers or optimizers, and the CLI stays audit-only. The
JSON report moves to schema version 2 for all of Phase 9; version 1 stays readable. Fingerprint
exposure is categorical (none, low, medium, high), and there is no optimization score: bundle metrics
and budget compliance instead. See [docs/reporting.md](docs/reporting.md).

| Step | Scope                                                                                                                                              | Status  |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1    | Report data and JSON schema v2: bundle metrics, Brotli on request (`report.brotli`) ([docs](docs/reporting.md#metrics))                            | ✅ Done |
| 2    | Detailed terminal report (`report.terminal`, `--report-terminal`), control characters escaped ([docs](docs/reporting.md#detailed-terminal-report)) | ✅ Done |
| 3    | HTML report                                                                                                                                        | ⏳      |
| 4    | Fingerprint exposure and optimization metrics: exposure categories, budget compliance                                                              | ⏳      |
| 5    | Build comparison API: `readReport` and `compareReports` in Core, no CLI command                                                                    | ⏳      |
| 6    | Documentation, examples, and compatibility                                                                                                         | ⏳      |

## License

MIT
