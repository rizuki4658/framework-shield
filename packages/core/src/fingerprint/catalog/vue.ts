import type { CatalogEntry, NotObservedEntry, SourceEvidence } from './evidence.js'

const VUE = { repository: 'vuejs/core', ref: 'v3.5.47' } as const

// The Vue runtime is bundled into one chunk per fixture.
const RUNTIME_FILES = {
  'vue-standalone': 'vue.global.prod.js',
  'vite-spa': 'assets/index-DyiyU32g.js',
  'nuxt-ssr': '_nuxt/BoL-GTdy.js',
  'nuxt-generate': '_nuxt/ozj05Xx0.js',
} as const

function observedEverywhere(occurrences: number): CatalogEntry['observed'] {
  return (Object.keys(RUNTIME_FILES) as (keyof typeof RUNTIME_FILES)[]).map((fixture) => ({
    fixture,
    file: RUNTIME_FILES[fixture],
    occurrences,
  }))
}

const SSR_FLAG: SourceEvidence = {
  ...VUE,
  path: 'rollup.config.js',
  line: 185,
  excerpt: '__SSR__: String(!isGlobalBuild),',
  explanation:
    '__SSR__ is true for every build except the global builds, so vue.global.prod.js leaves ' +
    'out code guarded by it.',
}

export const VUE_SIGNATURES: readonly CatalogEntry[] = [
  {
    id: 'vue-app-container-property',
    framework: 'vue',
    origin: '@vue/runtime-core (createApp)',
    artifactKinds: ['script'],
    pattern: '__vue_app__',
    confidence: 'high',
    description:
      'Vue stores the application instance on its mount container as the __vue_app__ property.',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/apiCreateApp.ts',
        line: 403,
        excerpt: ';(rootContainer as any).__vue_app__ = app',
        explanation:
          'app.mount() assigns the property unconditionally ("for devtools and telemetry"), ' +
          'also in production.',
      },
      {
        ...VUE,
        path: 'packages/runtime-core/src/apiCreateApp.ts',
        line: 443,
        excerpt: 'delete app._container.__vue_app__',
        explanation:
          'app.unmount() deletes it. A third reference at line 365 is inside a __DEV__ check, ' +
          'which matches the 2 occurrences in every fixture.',
      },
    ],
    observed: observedEverywhere(2),
    notObserved: [],
    limitations: [
      'The property is set on a DOM element at runtime; it is not an HTML attribute and never ' +
        'appears in static HTML.',
    ],
  },
  {
    id: 'vue-app-container-attribute',
    framework: 'vue',
    origin: '@vue/runtime-dom (createApp)',
    artifactKinds: ['script'],
    pattern: 'data-v-app',
    confidence: 'high',
    description: 'Vue marks the mount container with an empty data-v-app attribute.',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-dom/src/index.ts',
        line: 146,
        excerpt: "container.setAttribute('data-v-app', '')",
        explanation: 'app.mount() in the DOM renderer sets the attribute, also in production.',
      },
    ],
    observed: observedEverywhere(1),
    notObserved: [],
    limitations: [
      'This is the attribute name in the bundle. The attribute itself is added in the browser ' +
        'and is not in the static HTML of the fixtures.',
    ],
  },
  {
    id: 'vue-global-flag',
    framework: 'vue',
    origin: '@vue/runtime-core (createRenderer)',
    artifactKinds: ['script'],
    pattern: '__VUE__',
    confidence: 'high',
    description: 'Vue sets the global __VUE__ flag to true when it creates a renderer.',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/renderer.ts',
        line: 363,
        excerpt: 'target.__VUE__ = true',
        explanation:
          'baseCreateRenderer() sets it on globalThis without a development or feature flag check.',
      },
    ],
    observed: observedEverywhere(1),
    notObserved: [],
    limitations: [
      'The literal does not match longer names such as __VUE_INSTANCE_SETTERS__, because those ' +
        'continue after a single underscore.',
    ],
  },
  {
    id: 'vue-instance-setters-global',
    framework: 'vue',
    origin: '@vue/runtime-core (component instance tracking)',
    artifactKinds: ['script'],
    pattern: '__VUE_INSTANCE_SETTERS__',
    confidence: 'high',
    description:
      'Vue registers a global __VUE_INSTANCE_SETTERS__ array to share the current component ' +
      'instance between copies of Vue.',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/component.ts',
        line: 744,
        excerpt: 'if (__SSR__) {',
        explanation: 'The registration only exists in builds where __SSR__ is true.',
      },
      {
        ...VUE,
        path: 'packages/runtime-core/src/component.ts',
        line: 757,
        excerpt: '`__VUE_INSTANCE_SETTERS__`,',
        explanation:
          'The global key passed to registerGlobalSetter(), which stores it on globalThis.',
      },
      SSR_FLAG,
    ],
    observed: [
      { fixture: 'vite-spa', file: RUNTIME_FILES['vite-spa'], occurrences: 1 },
      { fixture: 'nuxt-ssr', file: RUNTIME_FILES['nuxt-ssr'], occurrences: 1 },
      { fixture: 'nuxt-generate', file: RUNTIME_FILES['nuxt-generate'], occurrences: 1 },
    ],
    notObserved: [
      {
        fixture: 'vue-standalone',
        reason: 'vue.global.prod.js is a global build, where __SSR__ is false.',
      },
    ],
    limitations: [
      'Absent from Vue global builds, so its absence does not rule out Vue.',
      'A related key, __VUE_SSR_SETTERS__, is registered by the same code and is not catalogued ' +
        'separately.',
    ],
  },
  {
    id: 'vue-reactive-flag',
    framework: 'vue',
    origin: '@vue/reactivity (ReactiveFlags)',
    artifactKinds: ['script'],
    pattern: '__v_isReactive',
    confidence: 'high',
    description: 'Vue reactivity marks reactive objects with the __v_isReactive flag.',
    source: [
      {
        ...VUE,
        path: 'packages/reactivity/src/constants.ts',
        line: 19,
        excerpt: "IS_REACTIVE = '__v_isReactive',",
        explanation:
          'ReactiveFlags is a const enum, so the string is inlined wherever the reactivity ' +
          'system checks the flag at runtime.',
      },
    ],
    observed: observedEverywhere(4),
    notObserved: [],
    limitations: [
      'Other ReactiveFlags (__v_skip, __v_isRef, __v_raw, and more) come from the same enum and ' +
        'are not catalogued separately.',
      'Libraries that integrate with Vue reactivity may also contain this string; the same count ' +
        'in every fixture suggests, but does not prove, that all occurrences come from Vue.',
    ],
  },
  {
    id: 'vue-runtime-error-reference',
    framework: 'vue',
    origin: '@vue/runtime-core (handleError)',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#runtime-',
    confidence: 'high',
    description:
      'Vue production builds refer to runtime errors by a vuejs.org error reference URL instead ' +
      'of a message.',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/errorHandling.ts',
        line: 127,
        excerpt: 'const errorInfo = __DEV__',
        explanation: 'Development builds use a message; production builds use the URL below.',
      },
      {
        ...VUE,
        path: 'packages/runtime-core/src/errorHandling.ts',
        line: 129,
        excerpt: ': `https://vuejs.org/error-reference/#runtime-${type}`',
        explanation: 'The production branch, passed to error handlers as the error info.',
      },
    ],
    observed: observedEverywhere(1),
    notObserved: [],
    limitations: [],
  },
  {
    id: 'vue-compiler-error-reference',
    framework: 'vue',
    origin: '@vue/compiler-core (createCompilerError)',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#compiler-',
    confidence: 'high',
    description:
      'The Vue template compiler is shipped to the browser, which happens with the full ' +
      '(runtime + compiler) build.',
    source: [
      {
        ...VUE,
        path: 'packages/compiler-core/src/errors.ts',
        line: 31,
        excerpt: '__DEV__ || !__BROWSER__',
        explanation: 'Production browser builds of the compiler use the URL below as the message.',
      },
      {
        ...VUE,
        path: 'packages/compiler-core/src/errors.ts',
        line: 33,
        excerpt: ': `https://vuejs.org/error-reference/#compiler-${code}`',
        explanation: 'The production browser branch.',
      },
      {
        ...VUE,
        path: 'rollup.config.js',
        line: 178,
        excerpt: '__BROWSER__: String(isBrowserBuild),',
        explanation: 'Global builds such as vue.global.prod.js are browser builds.',
      },
    ],
    observed: [
      { fixture: 'vue-standalone', file: RUNTIME_FILES['vue-standalone'], occurrences: 1 },
    ],
    notObserved: [
      {
        fixture: 'vite-spa',
        reason: 'Templates are precompiled by @vitejs/plugin-vue; the compiler is not bundled.',
      },
      { fixture: 'nuxt-ssr', reason: 'Templates are precompiled; the compiler is not bundled.' },
      {
        fixture: 'nuxt-generate',
        reason: 'Templates are precompiled; the compiler is not bundled.',
      },
    ],
    limitations: ['Indicates the runtime compiler only. Its absence does not rule out Vue.'],
  },
]

export const VUE_NOT_OBSERVED: readonly NotObservedEntry[] = [
  {
    pattern: '__VUE_DEVTOOLS_GLOBAL_HOOK__',
    framework: 'vue',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/renderer.ts',
        line: 364,
        excerpt: 'if (__DEV__ || __FEATURE_PROD_DEVTOOLS__) {',
        explanation: 'The devtools hook is only read when production devtools are enabled.',
      },
      {
        ...VUE,
        path: 'rollup.config.js',
        line: 195,
        excerpt: '__FEATURE_PROD_DEVTOOLS__: isBundlerESMBuild',
        explanation:
          'In bundler builds the flag is the __VUE_PROD_DEVTOOLS__ define of the project; in ' +
          'other builds it is false.',
      },
    ],
    reason: 'Production devtools are not enabled in any fixture.',
  },
  {
    pattern: '__vueParentComponent',
    framework: 'vue',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/renderer.ts',
        line: 740,
        excerpt: 'if (__DEV__ || __FEATURE_PROD_DEVTOOLS__) {',
        explanation: 'Elements get __vnode and __vueParentComponent only under this check.',
      },
      {
        ...VUE,
        path: 'packages/runtime-core/src/renderer.ts',
        line: 742,
        excerpt: "def(el, '__vueParentComponent', parentComponent, true)",
        explanation: 'The property definition inside the check.',
      },
    ],
    reason: 'Production devtools are not enabled in any fixture.',
  },
  {
    pattern: '__VUE_HMR_RUNTIME__',
    framework: 'vue',
    source: [
      {
        ...VUE,
        path: 'packages/runtime-core/src/hmr.ts',
        line: 42,
        excerpt: 'if (__DEV__) {',
        explanation: 'The HMR runtime global is only defined in development builds.',
      },
    ],
    reason: 'All fixtures are production builds.',
  },
]
