# Fingerprint fixtures

Every fingerprint signature in Framework Shield must be backed by evidence from a real production
build. The fixtures in `tests/fingerprint/fixtures/` are that ground truth: production output of the
playground projects, committed byte for byte, so tests run offline and deterministically.

## Fixtures

| Fixture          | Playground        | Build                                  | Content                                                |
| ---------------- | ----------------- | -------------------------------------- | ------------------------------------------------------ |
| `vue-standalone` | `playground/vue`  | Copies `vue.global.prod.js` and a page | `output/`                                              |
| `vite-spa`       | `playground/vite` | `vite build`                           | `output/`                                              |
| `nuxt-ssr`       | `playground/nuxt` | `nuxt build`                           | `output/` (public files), `rendered/` (HTML responses) |
| `nuxt-generate`  | `playground/nuxt` | `nuxt generate`                        | `output/` (prerendered site)                           |

Nuxt SSR and generate are separate fixtures because their output differs. For example, their entry
chunks and HTML differ: generated pages carry a `prerenderedAt` timestamp and `_payload.json` files.

An SSR build contains no HTML for the routes; it is rendered per request. `nuxt-ssr/rendered/` holds
the responses for `/` and `/about`, captured from the built server (`.output/server/index.mjs`). The
manifest records their status and headers, without headers that change on every request (`date`,
`connection`, `keep-alive`). The server bundle itself is not included, because it is not served to
browsers.

The playgrounds use default production settings. Deviations are listed in each manifest under
`build.notes`. The only deviation so far is an explicit `buildId: "fixture"` in Nuxt: without it,
Nuxt generates a random UUID per build, so every regeneration would rename files. Consequences:

- The value `fixture` is our configuration, not a framework fingerprint. It appears in HTML, URLs
  (`?_b=fixture`), payloads, and file names (`builds/meta/fixture.json`), and must never produce a
  finding.
- Only the structure around it (for example the `buildId` key) may become a signature, and only
  with source and build evidence.
- The fixtures say nothing about Nuxt's default build id behavior.

## Phase 4 variants

Each variant changes one setting of a default playground, in a separate configuration file, so the
defaults stay untouched. The deviation is recorded in the manifest under `build.notes`. Variants
provide evidence for Production Hardening and measurements; they are **not** part of the fingerprint
catalog's evidence matrix, which stays on the four default fixtures.

| Fixture                     | Deviation from   | Setting                                                             | Source of the option                                                                                                        |
| --------------------------- | ---------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `vite-spa-sourcemap`        | `vite-spa`       | `build.sourcemap: true`                                             | `vitejs/vite@v8.4.4` `packages/vite/src/node/build.ts:401` (default `false`)                                                |
| `vite-spa-sourcemap-hidden` | `vite-spa`       | `build.sourcemap: 'hidden'`                                         | Same option                                                                                                                 |
| `vite-spa-sourcemap-inline` | `vite-spa`       | `build.sourcemap: 'inline'`                                         | Same option; `build.ts:173-179` describes the data URI                                                                      |
| `vite-spa-prod-devtools`    | `vite-spa`       | `@vitejs/plugin-vue` `features.prodDevtools: true`                  | `vitejs/vite-plugin-vue@plugin-vue@6.1.1` `packages/plugin-vue/src/index.ts:146`, sets `__VUE_PROD_DEVTOOLS__` (`:315-317`) |
| `vue-standalone-dev`        | `vue-standalone` | `vue.global.js` (development build) instead of `vue.global.prod.js` | The page only swaps the file name                                                                                           |

The first four were regenerated three times, `vite-spa-sourcemap-inline` twice, with identical output; none has volatile files. With the
variant scripts in place, the default `vue-standalone` output is still byte-identical.

Not created:

- **A Nuxt source map variant** (`sourcemap.client: true` with `nuxt generate`) was built once and
  **not committed**: two of its client source maps embed absolute local build paths in
  `sourcesContent`, which would publish details of the machine that built it. One of its maps was
  also not reproducible between two builds. See [source-maps.md](source-maps.md#findings-phase-4-step-1).
  Nuxt source map behavior is to be verified in Phase 4 STEP 2 without exposing personal data.
- **`vite build --mode development`:** the mode alone does not change `NODE_ENV`
  (`vitejs/vite@v8.4.4` `packages/vite/src/node/config.ts:1506-1519`, `1861-1864`); a development
  build needs `NODE_ENV=development`, a different kind of variant that was not approved.

## Manifest

Each fixture has a `manifest.json`:

| Field          | Content                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------- |
| `build`        | Playground, package, command, output directory, configuration files, and deviations.     |
| `dependencies` | Exact installed versions, as resolution chains, e.g. `nuxt > @nuxt/vite-builder > vite`. |
| `generator`    | Node.js and pnpm versions, platform, and the SHA-256 of `pnpm-lock.yaml` used.           |
| `volatile`     | Files that change on every regeneration, why, and the code responsible.                  |
| `rendered`     | Captured responses (`nuxt-ssr` only).                                                    |
| `files`        | Every file with its size and SHA-256 hash.                                               |

## Integrity, reproducibility, and volatile files

These are three different guarantees:

| Guarantee             | Meaning                                                                     | Checked by                                      |
| --------------------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| Fixture integrity     | The committed fixture is exactly what its manifest lists, hash by hash.     | `tests/fingerprint/fixtures.test.ts`, every run |
| Build reproducibility | Regenerating with the same lockfile gives identical deterministic files.    | Comparing two regenerations (see below)         |
| Volatile artifacts    | Files that differ on every regeneration, listed with the reason and source. | The manifest `volatile` field                   |

Fixture integrity always holds for every file, volatile or not: the committed bytes match the
committed hashes. Volatile files are only exempt from reproducibility. They are never normalized or
edited to make hashes match. `.gitattributes` keeps Git from converting line endings, so the hashes
hold on every platform.

## Regenerating

```bash
nvm use
pnpm install --frozen-lockfile
pnpm fixtures:update                 # all fixtures
pnpm fixtures:update nuxt-ssr        # selected fixtures
```

All playground dependencies are pinned to exact versions, and the lockfile pins the rest. To test a
new framework version, change the pinned version in the playground's `package.json`, run
`pnpm install`, and regenerate.

## Rules

- **Never edit fixtures by hand,** including to make a test pass. Only `pnpm fixtures:update` writes
  them.
- **Review every fixture change in the Git diff.** Files listed under `volatile` change on every
  regeneration (timestamps); any other change needs an explanation.
- **When a fixture changes, review the catalog.** Re-check the build evidence of every signature
  that refers to it.
- **A fixture change is not proof that a framework changed its behavior.** It may come from a
  different configuration, toolchain, or dependency version. Compare the manifests first.
- **Claims are limited to the fixtures.** Write "observed in the Vue 3.5.47 production fixture", not
  "Vue always does X". A signature that was not found is "not observed in" the listed fixtures and
  files, not "absent from Vue".

## Volatile files

These files change on every regeneration, even with identical inputs. Everything else has been
verified to be byte-identical across two regenerations.

| Fixture         | Files                                                        | Cause                                                                                       |
| --------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `nuxt-ssr`      | `_nuxt/builds/latest.json`, `_nuxt/builds/meta/fixture.json` | Build timestamp: `@nuxt/nitro-server@4.7.1` `dist/index.mjs:453`, written at `:502-512`     |
| `nuxt-generate` | The same two files                                           | The same                                                                                    |
| `nuxt-generate` | Every prerendered `.html` and `_payload.json`                | `payload.prerenderedAt = Date.now()`: `nuxt@4.7.1` `dist/runtime/server/renderer/app.js:42` |

They are kept as built instead of normalized, because normalizing would be a manual change to the
fixture. As evidence, a volatile file is still valid for its **structure** (for example that a
`prerenderedAt` key exists), but its changing **values** (timestamps, ids) must never be used as a
signature.

## Limitations

- **Fixtures are minimal applications.** Signatures that only appear with other features (for
  example `<Suspense>`, `<Teleport>` content, or `<KeepAlive>`) are not covered until a playground
  uses them.
- **One platform.** Fixtures were generated on the platform in `generator.platform`. Builds are
  expected to be platform-independent, but this is not verified yet.
- **Static output only.** Attributes that JavaScript adds in the browser are not in any fixture; see
  the DOM analysis limitations in Phase 3.
- **HTTP headers are not part of the file catalog.** `nuxt-ssr` responses carry
  `x-powered-by: Nuxt` (recorded in the manifest). Headers come from a different source than build
  files, so they are out of scope for the Phase 3 catalog. They are a candidate for a later phase
  (an adapter with access to responses, a response header audit in Production Hardening, or a
  deployment audit) as a separate evidence type, and a header alone is not a vulnerability.
