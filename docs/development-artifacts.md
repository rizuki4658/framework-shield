# Development artifacts

`createDevelopmentArtifactAnalyzer()` (`development-artifacts`) is a Production Hardening analyzer
that reports development-only Vue code in the build output. It is **required** by default
(`{ required: false }` changes that).

```ts
import { createAnalyzerRegistry, createDevelopmentArtifactAnalyzer } from '@framework-shield/core'

const registry = createAnalyzerRegistry([createDevelopmentArtifactAnalyzer()])
```

## Rules

| Rule                              | Default severity | Reported when                                                                        |
| --------------------------------- | ---------------- | ------------------------------------------------------------------------------------ |
| `hardening/vue-development-build` | medium           | A script contains the Vue development build.                                         |
| `hardening/vue-prod-devtools`     | medium           | A script that is not a development build contains the Vue devtools integration hook. |

Each script is judged on its own. Styles and HTML are not searched.

### Development build

| Indicator                                    | Role                                                  | Confidence                       |
| -------------------------------------------- | ----------------------------------------------------- | -------------------------------- |
| `__VUE_HMR_RUNTIME__`                        | Primary: defined only in development builds           | `high`                           |
| `[Vue warn]`                                 | Development warning prefix; can be an ordinary string | `medium` when it is the only one |
| `You are running a development build of Vue` | Supplementary: logged by development global builds    | Never required for a finding     |

The finding reports how often each indicator occurs. The notice alone does not trigger it: bundler
development builds never log it.

### Devtools hook

`__VUE_DEVTOOLS_GLOBAL_HOOK__` in a production build means Vue's production devtools support is
built in (for example through the `__VUE_PROD_DEVTOOLS__` define or `@vitejs/plugin-vue`
`features.prodDevtools`). It does **not** mean that anyone uses Vue Devtools.

| Signal                                                                 | Confidence |
| ---------------------------------------------------------------------- | ---------- |
| The hook and `__vueParentComponent` (same Vue condition)               | `high`     |
| The hook alone (devtools integration code of a library may contain it) | `medium`   |

A development build always contains the hook, so `vue-prod-devtools` is not reported for an artifact
that is classified as a development build.

## Severity

Both rules are `medium`. The analyzer sees the build output, not the deployment, so it cannot verify
that development code is active in production. `high` requires such verification
(`SEVERITY_DEFINITIONS`). Findings follow `failOn` like every other finding: with the default
`failOn: 'critical'` they are reported but do not fail the build.

## Evidence

Source evidence (`vuejs/core@v3.5.47`, verified with `pnpm evidence:verify`):

| Literal                        | Source                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `__VUE_HMR_RUNTIME__`          | `runtime-core/src/hmr.ts:42-43`, inside `if (__DEV__)`                                                   |
| `[Vue warn]`                   | `runtime-core/src/warning.ts:65`; `warn` is a no-op in production (`runtime-core/src/index.ts:133`)      |
| The development build notice   | `vue/src/dev.ts:5-7`, only when not an ESM bundler build; called under `__DEV__` (`vue/src/index.ts:24`) |
| `__VUE_DEVTOOLS_GLOBAL_HOOK__` | `runtime-core/src/renderer.ts:364-365`, under `__DEV__ \|\| __FEATURE_PROD_DEVTOOLS__`                   |
| `__vueParentComponent`         | `runtime-core/src/renderer.ts:742`, under the same condition                                             |
| `features.prodDevtools`        | `vitejs/vite-plugin-vue@plugin-vue@6.1.1` `packages/plugin-vue/src/index.ts:146`                         |

Build evidence (`tests/hardening/development-artifacts.test.ts`, all fixtures):

| Fixture                  | Finding                                                                        |
| ------------------------ | ------------------------------------------------------------------------------ |
| `vue-standalone-dev`     | `vue-development-build` in `vue.global.js`, high (HMR 1, warnings 4, notice 1) |
| `vite-spa-prod-devtools` | `vue-prod-devtools` in the bundle, high (hook 1, `__vueParentComponent` 1)     |
| The seven other fixtures | nothing                                                                        |

## Limitations

- Literal matching: minifiers keep these identifiers and strings in the observed builds, but another
  build may rename or split them.
- A bundler development build (`NODE_ENV=development`) has no fixture; it is expected to contain the
  HMR runtime and warnings, which is not verified.
- The analyzer cannot tell whether the output is deployed.

Not covered (each needs its own proposal with source and build evidence): the Vite HMR client, Nuxt
Devtools, `.env` files in the output, `debugger` and `console.log` statements, `process.env.NODE_ENV`
remnants, and bundler development builds.
