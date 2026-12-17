// Source evidence for the Production Hardening analyzers, verified against the
// framework repositories by `pnpm evidence:verify`. Build evidence is checked
// by the fixture tests next to this file.
import type { SourceEvidence } from '../fingerprint/evidence/index.js'

const VUE = { repository: 'vuejs/core', ref: 'v3.5.47' } as const
const PLUGIN_VUE = { repository: 'vitejs/vite-plugin-vue', ref: 'plugin-vue@6.1.1' } as const

export const DEVELOPMENT_ARTIFACT_EVIDENCE: readonly SourceEvidence[] = [
  {
    ...VUE,
    path: 'packages/runtime-core/src/hmr.ts',
    line: 42,
    excerpt: 'if (__DEV__) {',
    explanation: 'The HMR runtime global exists only in development builds.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/hmr.ts',
    line: 43,
    excerpt: 'getGlobalThis().__VUE_HMR_RUNTIME__ = {',
    explanation: 'The literal the analyzer uses as its primary development-build indicator.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/warning.ts',
    line: 65,
    excerpt: '`[Vue warn]: ${msg}`',
    explanation: 'The prefix of development warnings.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/index.ts',
    line: 133,
    excerpt: 'export const warn = (__DEV__ ? _warn : NOOP) as typeof _warn',
    explanation: 'In production builds, warn is a no-op, so the prefix is not included.',
  },
  {
    ...VUE,
    path: 'packages/vue/src/dev.ts',
    line: 5,
    excerpt: 'if (!__ESM_BUNDLER__) {',
    explanation: 'The development build notice is only logged by non-bundler (global) builds.',
  },
  {
    ...VUE,
    path: 'packages/vue/src/dev.ts',
    line: 7,
    excerpt: '`You are running a development build of Vue.\\n`',
    explanation: 'The supplementary notice; never required for a finding.',
  },
  {
    ...VUE,
    path: 'packages/vue/src/index.ts',
    line: 24,
    excerpt: 'if (__DEV__) {',
    explanation: 'initDev(), which logs the notice, runs only in development builds.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/renderer.ts',
    line: 364,
    excerpt: 'if (__DEV__ || __FEATURE_PROD_DEVTOOLS__) {',
    explanation:
      'The devtools hook is read only in development builds or with production devtools.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/renderer.ts',
    line: 365,
    excerpt: 'setDevtoolsHook(target.__VUE_DEVTOOLS_GLOBAL_HOOK__, target)',
    explanation: 'The hook literal the analyzer detects.',
  },
  {
    ...VUE,
    path: 'packages/runtime-core/src/renderer.ts',
    line: 742,
    excerpt: "def(el, '__vueParentComponent', parentComponent, true)",
    explanation: 'Defined under the same condition as the hook (line 740); corroborates it.',
  },
  {
    ...PLUGIN_VUE,
    path: 'packages/plugin-vue/src/index.ts',
    line: 146,
    excerpt: 'prodDevtools?: boolean',
    explanation: 'The option the vite-spa-prod-devtools fixture enables.',
  },
]

const NUXT = { repository: 'nuxt/nuxt', ref: 'v4.7.1' } as const

/** Why the metadata analyzer reports or skips the comments and files it does. */
export const METADATA_EVIDENCE: readonly SourceEvidence[] = [
  {
    ...VUE,
    path: 'rollup.config.js',
    line: 52,
    excerpt: '* @license MIT',
    explanation: 'The license banner of every Vue build, with the package version (line 50).',
  },
  {
    ...VUE,
    path: 'rollup.config.js',
    line: 144,
    excerpt: 'output.banner = banner',
    explanation: 'The banner is put at the start of the output, which is where comments are read.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/render.ts',
    line: 234,
    excerpt: 'push(`<!---->`)',
    explanation: 'Empty comment rendered in place of content; a functional marker.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/render.ts',
    line: 260,
    excerpt: ': `<!---->`,',
    explanation: 'Empty comment vnode; a functional marker.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/render.ts',
    line: 271,
    excerpt: 'push(`<!--[-->`) // open',
    explanation: 'Fragment start marker that hydration relies on.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/render.ts',
    line: 278,
    excerpt: 'push(`<!--]-->`) // close',
    explanation: 'Fragment end marker that hydration relies on.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/helpers/ssrRenderTeleport.ts',
    line: 17,
    excerpt: "parentPush('<!--teleport start-->')",
    explanation: 'Teleport start marker.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/helpers/ssrRenderTeleport.ts',
    line: 33,
    excerpt: '`<!--teleport start anchor--><!--teleport anchor-->`',
    explanation: 'Teleport anchor markers.',
  },
  {
    ...VUE,
    path: 'packages/server-renderer/src/helpers/ssrRenderTeleport.ts',
    line: 49,
    excerpt: "parentPush('<!--teleport end-->')",
    explanation: 'Teleport end marker.',
  },
  {
    ...NUXT,
    path: 'packages/vite/src/plugins/compile-hints.ts',
    line: 4,
    excerpt: "const COMPILE_HINT = '//# allFunctionsCalledOnLoad\\n'",
    explanation:
      'The V8 explicit compile hint Nuxt emits (see v8.dev/blog/explicit-compile-hints).',
  },
  {
    ...NUXT,
    path: 'packages/vite/src/plugins/compile-hints.ts',
    line: 46,
    excerpt: 'chunk.code = COMPILE_HINT + chunk.code',
    explanation: 'It is put at the start of chunks, where comments are read; never reported.',
  },
  {
    ...NUXT,
    path: 'packages/nuxt/src/app/plugins/check-outdated-build.client.ts',
    line: 28,
    excerpt: "buildAssetsURL('builds/latest.json')",
    explanation:
      'The client fetches the build manifest at runtime; it is functional, not leftover.',
  },
  {
    ...NUXT,
    path: 'packages/nitro-server/src/app-manifest.ts',
    line: 99,
    excerpt: 'meta/${buildId}.json',
    explanation: 'The build metadata file written with the manifest; never reported.',
  },
]
