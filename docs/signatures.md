# Fingerprint signatures

The fingerprint catalog lists literal signatures that identify Vue and Nuxt in production builds.
Every entry has **source evidence** (the framework code that produces it, at the exact version
tag) and **build evidence** (where it occurs in the committed fixtures; see
[fixtures.md](fixtures.md)). Claims are limited to the fixtures: "observed in the Vue 3.5.47
production fixtures", never "Vue always does this".

Each entry carries three independent assessments: confidence, category, and severity (see
[Assessment](#assessment-phase-3-step-5)). This page summarizes the catalog; the sources are
authoritative.

## Usage (Phase 3 STEP 6)

```ts
import {
  createAnalyzerRegistry,
  createFrameworkFingerprintAnalyzer,
  FINGERPRINT_CATALOG,
  runAudit,
  summarizeFrameworks,
} from '@framework-shield/core'

const result = await runAudit({
  registry: createAnalyzerRegistry([createFrameworkFingerprintAnalyzer()]),
  build,
  config,
})
const frameworks = summarizeFrameworks(result.findings.map((finding) => finding.finding))
// [{ framework: 'nuxt', confidence: 'high', signatures: [...], version: { status: 'not-identified', ... } }, ...]
```

| Export                                 | Purpose                                                                                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createFrameworkFingerprintAnalyzer()` | One analyzer (`framework-fingerprint`) with one rule per signature. Optional by default (`required: false`): a failure is a warning diagnostic and does not fail the build. Pass `{ required: true }` to change that.     |
| `FINGERPRINT_CATALOG`                  | Public metadata of every signature (`FingerprintCatalogEntry`): id, rule id, framework, title, description, artifact kinds, confidence, category and its rationale, severity, `configurable`, and `verifiedWith`. Frozen. |
| `summarizeFrameworks(findings)`        | The detected frameworks, from findings of catalog rules (`FrameworkSummary`). Not part of the report yet.                                                                                                                 |

The detection literals are not part of the public metadata: they are an implementation detail of
the analyzer and may change without a breaking change of the catalog.

### Verified versions

`verifiedWith` lists the framework versions of the production fixtures in which the signature was
observed, for example `{ vue: '3.5.47', nuxt: '4.7.1' }`. It is not a supported version range:

- Versions in `verifiedWith` are verified by fixtures and evidence.
- Other versions are not verified by the current fixtures. The analyzer still runs on them.
- A version missing from `verifiedWith` is not evidence that the signature differs there.

Findings carry no "unverified version" marker, because the catalog cannot prove which version a
build uses.

### Where things live

| Part                                                                                        | Location                                 | Published |
| ------------------------------------------------------------------------------------------- | ---------------------------------------- | --------- |
| Detection literals and public metadata                                                      | `packages/core/src/fingerprint/catalog/` | Yes       |
| Evidence (source and build evidence, not observed records, confidence factors, limitations) | `tests/fingerprint/evidence/`            | No        |

Tests keep both sides consistent: every catalog entry has an evidence record and vice versa, the
published metadata equals what the evidence states, `verifiedWith` is derived from the observations
and fixture manifests, and the analyzer searches for exactly the evidence literal (it must match the
literal, and neither the literal without its first nor without its last character).

## Verification

| What                           | How                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build evidence                 | `tests/fingerprint/catalog.test.ts` scans every fixture on every test run: the files and occurrence counts must match the evidence exactly.                                                            |
| The published analyzer         | The same test runs `createFrameworkFingerprintAnalyzer()` over every fixture and compares the counts; integration tests do the same with the built package, and the Node.js 14 smoke test runs it too. |
| Not application code           | No pattern may occur in the playground sources, so matches come from the framework, not from our test application.                                                                                     |
| Version of the source evidence | Every source reference must use the tag of the version recorded in the fixture manifests.                                                                                                              |
| Source evidence                | `pnpm evidence:verify` fetches every cited line from GitHub and checks that it contains the excerpt. It needs network access.                                                                          |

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

## Assessment (Phase 3 STEP 5)

Confidence, category, and severity are independent. None is derived from another.

### Confidence

Confidence measures how strongly the evidence attributes a signature to the framework:

| Level    | Criteria                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `high`   | Source and production build evidence exist, the origin is specific to the framework, and the observations are consistent with the inspected source.                             |
| `medium` | The evidence supports the attribution, but the literal is not fully unique, may also come from application or dependency code, or the link between source and build is limited. |
| `low`    | The attribution is weak, the literal is generic, or the evidence does not establish its origin and context.                                                                     |

A namespace or naming pattern alone never makes an entry `high`, and confidence never says that a
signature is safe to remove. Every entry records four factors: uniqueness, attribution, production
context, and other origins. Identifiers that framework detection code typically checks
(`window.__VUE__`, `__vue_app__`, `data-v-app`, `window.__NUXT__`, `__NUXT_DATA__`) are `medium`:
multi-framework monitoring, analytics, or testing SDKs may check them and be bundled into sites that
do not use the framework (plausible, not observed). No entry is production-specific except the two
error reference URLs; there is no development fixture to confirm this.

### Category

| Category               | Meaning                                                                                               | Entries |
| ---------------------- | ----------------------------------------------------------------------------------------------------- | ------- |
| `runtime-required`     | Needed by runtime or hydration behavior in the tested configuration, shown by the code that reads it. | 9       |
| `build-removable`      | Removable through supported configuration or build process without breaking functionality.            | 0       |
| `development-residual` | A development artifact proven to remain in a production build.                                        | 0       |
| `unclassified`         | Enough evidence to be a fingerprint, not enough for a category. Not an error; the reason is recorded. | 7       |

Every category other than `unclassified` cites the source code that makes it true, verified by
`pnpm evidence:verify` like the rest of the catalog.

| Signature                                               | Category           | Basis                                                                                                                                                         |
| ------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__VUE_INSTANCE_SETTERS__`                              | `runtime-required` | Current-instance setters are stored and read under the key (`component.ts:749, 779`).                                                                         |
| `__v_isReactive`                                        | `runtime-required` | `isReactive()` reads it and reactive proxies answer it (`reactive.ts:331`, `baseHandlers.ts:60`).                                                             |
| `__NUXT__`, `window.__NUXT__.config=`                   | `runtime-required` | The client copies `window.__NUXT__` into its payload (`nuxt.ts:329`, `payload.ts:302`).                                                                       |
| `__NUXT_DATA__` (script), `id="__NUXT_DATA__"` (HTML)   | `runtime-required` | The client parses the payload element (`payload.ts:287`).                                                                                                     |
| `__nuxt_app_ctx__`                                      | `runtime-required` | App contexts are stored and read there (`context.ts:15, 19`).                                                                                                 |
| `{"imports":{"#entry":`                                 | `runtime-required` | Every non-entry chunk imports `from"#entry"` (build evidence, verified by tests), which browsers resolve only through an import map. Not tested in a browser. |
| `<!--[-->`                                              | `runtime-required` | Hydration identifies fragments by the comment (`hydration.ts:146`).                                                                                           |
| `__vue_app__`, `data-v-app`, `__VUE__`, `#runtime-` URL | `unclassified`     | Set unconditionally, not shown to be needed, and no supported option removes them.                                                                            |
| `id="__nuxt"`, `id="teleports"`                         | `unclassified`     | `app.rootId` and `app.teleportId` change them, but removal without breaking is not tested.                                                                    |
| `#compiler-` URL                                        | `unclassified`     | `vite-spa` shows precompiled templates leave out the compiler, but that is a different build approach, not a tested configuration change.                     |

`build-removable` requires functional evidence that removing the signature does not break what
depends on it. That needs browser execution (mounting, hydration, teleports), which is out of scope
for Phase 3. Static consistency (for example a variant fixture where the literal disappears) may
support such a claim but is never treated as functional proof. The `configurable` metadata records
which option changes a signature, independently of its category.

`runtime-required` claims rest on the source code that reads the signature and, for `#entry`, on
build evidence; they are not tested by removing the signature in a browser either.

### Severity

Framework fingerprints are not vulnerabilities on their own. Every entry is `informational`, with
the rationale "identifies the framework only; no concrete security or operational impact is
evidenced". Severity is not derived from category or confidence: a higher severity needs a concrete
security or operational impact with its own evidence. Fingerprint findings are never `critical`.

### Rules and remediation

Each signature has its own rule, `fingerprint/<signature id>` (16 rules), so users can turn off or
re-rate any single finding, and an entry can be reclassified without affecting others. Results can
still be grouped for display.

Only `runtime-required` findings carry a remediation: `unsafe`, "do not remove". Other findings
carry none, because no entry has evidence that removing it is safe.

### Framework summary

`summarizeFrameworks()` summarizes the findings per framework: the matched signatures, the highest
confidence among them (matches do not add up to a higher confidence), and the version. No catalogued
signature identifies a version, so the version is always `not-identified`; it is never guessed. In
the fixtures it detects Vue in all four and Nuxt in both Nuxt fixtures.

The report includes it as `exposure.frameworks`, next to the fingerprint exposure level that the
catalog signatures (by their confidence) and a few hardening findings give: see
[reporting.md](reporting.md#fingerprint-exposure). `none` there means that no catalogued signal was
found, not that the framework cannot be recognized. Besides the catalog, the Vue devtools hook of a
production build (`hardening/vue-prod-devtools`) also counts there as a high exposure signal.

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
