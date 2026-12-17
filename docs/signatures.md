# Fingerprint signatures

The fingerprint catalog lists literal signatures that identify Vue and Nuxt in production builds.
Every entry has **source evidence** (the framework code that produces it, at the exact version
tag) and **build evidence** (where it occurs in the committed fixtures; see
[fixtures.md](fixtures.md)). Claims are limited to the fixtures: "observed in the Vue 3.5.47
production fixtures", never "Vue always does this".

The catalog lives in `packages/core/src/fingerprint/catalog/`. It is internal: the public API,
rules, severities, categories (`runtime-required`, `build-removable`, `development-residual`), and
`runtimeRequired` are decided in later Phase 3 steps. This page summarizes it; the catalog source
is authoritative.

Until STEP 6, the catalog stays in `packages/core` so the remaining steps can use it, and tests
import it by relative path. STEP 6 decides how runtime patterns, catalog metadata, and evidence are
separated; the evidence is not assumed to ship in the published `dist/`.

## Verification

| What                           | How                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Build evidence                 | `tests/fingerprint/catalog.test.ts` scans every fixture on every test run: the files and occurrence counts must match the catalog exactly. |
| The fingerprint engine         | The same test runs every entry through `createFingerprintAnalyzer` and compares the counts.                                                |
| Not application code           | No pattern may occur in the playground sources, so matches come from the framework, not from our test application.                         |
| Version of the source evidence | Every source reference must use the tag of the version recorded in the fixture manifests.                                                  |
| Source evidence                | `pnpm evidence:verify` fetches every cited line from GitHub and checks that it contains the excerpt. It needs network access.              |

## Script signatures (Phase 3 STEP 2)

Scope: `script` artifacts (`.js`, `.mjs`, `.cjs`) of each fixture's `output/`. Counts are
non-overlapping literal occurrences.

| Id                             | Pattern                                        | Origin                             | vue-standalone | vite-spa | nuxt-ssr | nuxt-generate | Confidence |
| ------------------------------ | ---------------------------------------------- | ---------------------------------- | -------------- | -------- | -------- | ------------- | ---------- |
| `vue-app-container-property`   | `__vue_app__`                                  | `@vue/runtime-core` createApp      | 2              | 2        | 2        | 2             | medium     |
| `vue-app-container-attribute`  | `data-v-app`                                   | `@vue/runtime-dom` createApp       | 1              | 1        | 1        | 1             | medium     |
| `vue-global-flag`              | `__VUE__`                                      | `@vue/runtime-core` createRenderer | 1              | 1        | 1        | 1             | medium     |
| `vue-instance-setters-global`  | `__VUE_INSTANCE_SETTERS__`                     | `@vue/runtime-core` component      | –              | 1        | 1        | 1             | high       |
| `vue-reactive-flag`            | `__v_isReactive`                               | `@vue/reactivity` ReactiveFlags    | 4              | 4        | 4        | 4             | medium     |
| `vue-runtime-error-reference`  | `https://vuejs.org/error-reference/#runtime-`  | `@vue/runtime-core` handleError    | 1              | 1        | 1        | 1             | high       |
| `vue-compiler-error-reference` | `https://vuejs.org/error-reference/#compiler-` | `@vue/compiler-core`               | 1              | –        | –        | –             | high       |
| `nuxt-payload-global`          | `__NUXT__`                                     | `nuxt` app runtime                 | –              | –        | 5        | 5             | medium     |
| `nuxt-data-element-id`         | `__NUXT_DATA__`                                | `nuxt` app runtime                 | –              | –        | 2        | 2             | medium     |
| `nuxt-app-context-global`      | `__nuxt_app_ctx__`                             | `nuxt` app runtime context         | –              | –        | 1        | 1             | high       |

Each occurrence is in a single file per fixture: the chunk that contains the framework runtime.

### Confidence (provisional)

A namespaced identifier is one indicator, never proof on its own. Every entry records a
provisional assessment of four factors: **uniqueness** of the literal, **attribution** to the
framework through the source evidence, **production context** (whether it is specific to
production builds), and **other origins** (application code, dependencies, or tools that may
contain the same literal). Formal criteria follow in STEP 5.

Until then, one rule applies: an entry is `high` only if no other origin is plausible. Identifiers
that framework detection code typically checks, such as `window.__VUE__`, `__vue_app__`,
`data-v-app`, `window.__NUXT__`, and `__NUXT_DATA__`, are `medium`: multi-framework monitoring,
analytics, or testing SDKs may check them and be bundled into sites that do not use the framework.
This is plausible, not observed. `__v_isReactive` is `medium` because libraries that integrate
with Vue reactivity may contain it.

No entry is production-specific except the two error reference URLs: the other sources set their
identifier without a development-only check. There is no development fixture to confirm this.

Notable results, each explained by the source:

- **`__vue_app__` occurs twice everywhere.** `apiCreateApp.ts` references it three times; the
  reference at line 365 is inside a `__DEV__` check, leaving lines 403 (set on mount) and 443
  (deleted on unmount).
- **`__VUE_INSTANCE_SETTERS__` is absent from `vue-standalone`.** It is registered inside
  `if (__SSR__)` (`component.ts:744`), and `__SSR__` is false for global builds
  (`rollup.config.js:185`). Its absence does not rule out Vue.
- **The compiler error URL appears only in `vue-standalone`.** The global build ships the template
  compiler; Vite and Nuxt precompile templates. It indicates the runtime compiler, not Vue in
  general.

## HTML signatures (Phase 3 STEP 3)

Scope: static `html` artifacts only. For `nuxt-ssr`, the HTML exists only as captured server
responses (`rendered/`); its build output has no HTML. Counts per page.

| Id                          | Pattern                   | Origin                         | Configurable                   | nuxt-ssr (rendered)                  | nuxt-generate (output)               | Confidence |
| --------------------------- | ------------------------- | ------------------------------ | ------------------------------ | ------------------------------------ | ------------------------------------ | ---------- |
| `nuxt-root-element`         | `id="__nuxt"`             | `nuxt` server renderer         | `app.rootId` (`__nuxt`)        | 1 in each of 2 pages                 | 1 in each of 4 pages                 | high       |
| `nuxt-teleport-element`     | `id="teleports"`          | `nuxt` server renderer         | `app.teleportId` (`teleports`) | 1 in each of 2 pages                 | 1 in each of 4 pages                 | low        |
| `nuxt-inline-config-script` | `window.__NUXT__.config=` | `nuxt` server renderer payload | –                              | 1 in each of 2 pages                 | 1 in each of 4 pages                 | high       |
| `nuxt-payload-element`      | `id="__NUXT_DATA__"`      | `nuxt` server renderer payload | –                              | 1 in each of 2 pages                 | 1 in each of 4 pages                 | high       |
| `nuxt-entry-import-map`     | `{"imports":{"#entry":`   | `nuxt` server renderer head    | –                              | 1 in each of 2 pages                 | 1 in each of 4 pages                 | medium     |
| `vue-ssr-fragment-marker`   | `<!--[-->`                | `@vue/server-renderer`         | –                              | `index.html` 2, `about/index.html` 1 | `index.html` 2, `about/index.html` 1 | medium     |

None of them occurs in `vue-standalone` or `vite-spa`.

Notes:

- **Server-rendered HTML is not a build file.** A scan of a Nuxt SSR build output (`.output/public`)
  never sees these signatures; only prerendered pages (`nuxt generate`) contain them. Detecting
  them in SSR applications needs access to responses (an adapter or a deployment audit), which is
  a different evidence source.
- **Configurable defaults** are recorded with the option that controls them. Classification
  (STEP 5) decides how they are treated; the fixtures use the defaults.
- **`<!--[-->` identifies Vue server-side rendering, not Nuxt.** It is absent from the
  `nuxt-generate` fallback pages `200.html` and `404.html`, which are client-rendered
  (`data-ssr="false"`). Other server renderers may use the same comment (reportedly Svelte 5, not
  verified here), so it is `medium`.
- **`id="teleports"` is `low`:** a generic word that any application could use as an id.
- **Values are not signatures.** The inline config contains our configured `buildId` (`fixture`),
  which is never matched.

### Application-authored HTML

The HTML of `vue-standalone` and the template of `vite-spa` are written by the application
(`playground/*/index.html`), not generated by Vue. They contain no catalogued signature, and the
test that rejects patterns found in playground sources keeps it that way. In particular, the
`vue.global.prod.js` file name in `vue-standalone` is the application's choice of script URL.

## Not observed

Looked for in the listed artifact kinds of all four fixtures (both locations) and not found. These are results for these
fixtures only, not claims about Vue in general.

| Pattern                        | Why, according to the source                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `__VUE_DEVTOOLS_GLOBAL_HOOK__` | Read only if `__DEV__ \|\| __FEATURE_PROD_DEVTOOLS__` (`renderer.ts:364`); production devtools are not enabled in any fixture. |
| `__vueParentComponent`         | Defined on elements only under the same check (`renderer.ts:740-742`).                                                         |
| `__VUE_HMR_RUNTIME__`          | Defined only in development builds (`hmr.ts:42`).                                                                              |

`__FEATURE_PROD_DEVTOOLS__` is the project's `__VUE_PROD_DEVTOOLS__` define in bundler builds and
`false` in other builds (`rollup.config.js:195`). A build with production devtools enabled would
need its own fixture before any claim about it.

## Deferred candidates

Observed in the fixtures but not catalogued yet. They are not hypotheses: the reasons are about
precision or classification.

| Candidate                             | Reason                                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `__VUE_SSR_SETTERS__`                 | Registered by the same code as `__VUE_INSTANCE_SETTERS__`; one entry is enough.                                                     |
| `__v_skip`, `__v_isRef`, `__v_raw`, … | Same `ReactiveFlags` enum as `__v_isReactive`. `__v_isRef` counts differ between fixtures (8, 5, 7, 7), so other code also uses it. |
| `__vccOpts`, `__scopeId`              | Mixed origin: the Vue runtime and code generated by `@vitejs/plugin-vue` for each component. Counts depend on the application.      |
| `$nuxt`                               | Short literal (`nuxt.ts:379-380`) that application code may also contain.                                                           |
| `nuxt-app`                            | Default `appId`, a configurable value. Classification (STEP 5) must decide how configurable signatures are treated.                 |
| `buildAssetsDir`, `#__nuxt`           | Configurable values or generated at build time; their source is not located yet.                                                    |

## Limitations

- **Literal matching only.** A literal can also appear in unrelated code, which is why every entry
  has a confidence and the catalog prefers namespaced identifiers.
- **Occurrence counts are build-specific.** They hold for these fixtures; minifiers and versions
  can change them. A changed count after regenerating fixtures requires reviewing the entry.
- **Artifact paths contain content hashes** (for example `_nuxt/BoL-GTdy.js`) and change with
  every framework or application change.
- **Static HTML only.** Attributes added by JavaScript in the browser (for example `data-v-app`) are
  never in static HTML, and this is not a runtime DOM inspection. HTML minification or different
  attribute quoting may prevent a literal match.
- **Source maps** belong to Production Hardening and are not analyzed here.
