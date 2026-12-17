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
