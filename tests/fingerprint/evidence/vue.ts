import type { EvidenceRecord, NotObservedEntry, SourceEvidence } from './evidence.js'
import { IDENTIFIES_FRAMEWORK_ONLY } from './shared.js'

const VUE = { repository: 'vuejs/core', ref: 'v3.5.47' } as const

// The Vue runtime is bundled into one chunk per fixture.
const RUNTIME_FILES = {
  'vue-standalone': 'vue.global.prod.js',
  'vite-spa': 'assets/index-DyiyU32g.js',
  'nuxt-ssr': '_nuxt/BoL-GTdy.js',
  'nuxt-generate': '_nuxt/ozj05Xx0.js',
} as const

function observedEverywhere(occurrences: number): EvidenceRecord['observed'] {
  return (Object.keys(RUNTIME_FILES) as (keyof typeof RUNTIME_FILES)[]).map((fixture) => ({
    fixture,
    location: 'output',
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

export const VUE_SIGNATURES: readonly EvidenceRecord[] = [
  {
    id: 'vue-app-container-property',
    title: 'Vue app container property',
    framework: 'vue',
    origin: '@vue/runtime-core (createApp)',
    artifactKinds: ['script'],
    pattern: '__vue_app__',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Vue-specific property name.',
      attribution: 'Assigned by app.mount() in @vue/runtime-core (apiCreateApp.ts:403).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Plausible, not observed: code that detects frameworks, such as multi-framework monitoring, analytics, or testing SDKs, may check this identifier and be bundled into sites that do not use Vue. Application code may also read it.',
    },
    classification: {
      category: 'unclassified',
      rationale:
        'Set unconditionally by app.mount() and deleted by app.unmount(). No production code path that depends on it was identified, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
    title: 'Vue app container attribute',
    framework: 'vue',
    origin: '@vue/runtime-dom (createApp)',
    artifactKinds: ['script'],
    pattern: 'data-v-app',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness:
        'Vue-specific attribute name. The scoped style ids in the fixtures (e.g. data-v-30560679) are hexadecimal, so none of them contains data-v-app.',
      attribution: 'Set by app.mount() in @vue/runtime-dom (index.ts:146).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Plausible, not observed: code that detects frameworks, such as multi-framework monitoring, analytics, or testing SDKs, may check this identifier and be bundled into sites that do not use Vue. Application code or CSS-in-JS may also select [data-v-app].',
    },
    classification: {
      category: 'unclassified',
      rationale:
        'Set unconditionally by app.mount(). No production code path in Vue that reads it was identified, application CSS may select it, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
    title: 'Vue global flag',
    framework: 'vue',
    origin: '@vue/runtime-core (createRenderer)',
    artifactKinds: ['script'],
    pattern: '__VUE__',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Short global name; namespaced, but the kind of flag detection code checks.',
      attribution: 'Set by baseCreateRenderer() in @vue/runtime-core (renderer.ts:363).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Plausible, not observed: code that detects frameworks, such as multi-framework monitoring, analytics, or testing SDKs, may check this identifier and be bundled into sites that do not use Vue.',
    },
    classification: {
      category: 'unclassified',
      rationale:
        'Set unconditionally by createRenderer(). It is read only under a devtools check that is off in the fixtures, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
    title: 'Vue instance setters global',
    framework: 'vue',
    origin: '@vue/runtime-core (component instance tracking)',
    artifactKinds: ['script'],
    pattern: '__VUE_INSTANCE_SETTERS__',
    confidence: 'high',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Long, Vue-specific global key.',
      attribution: 'Registered only by @vue/runtime-core under __SSR__ (component.ts:744, 757).',
      productionContext:
        'Not production-specific: guarded by __SSR__, not by a development check. Absent from global builds.',
      otherOrigins:
        'No other origin known: it is internal plumbing for sharing state between copies of the Vue runtime, not a detection target.',
    },
    classification: {
      category: 'runtime-required',
      rationale:
        'Vue tracks the current component instance through setters stored under this global key, on every component setup.',
      source: [
        {
          ...VUE,
          path: 'packages/runtime-core/src/component.ts',
          line: 749,
          excerpt: 'if (!(setters = g[key])) setters = g[key] = []',
          explanation: 'registerGlobalSetter() stores and reads the setters under the key.',
        },
        {
          ...VUE,
          path: 'packages/runtime-core/src/component.ts',
          line: 779,
          excerpt: 'internalSetCurrentInstance(instance)',
          explanation: 'setCurrentInstance() calls the registered setters.',
        },
      ],
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
      { fixture: 'vite-spa', location: 'output', file: RUNTIME_FILES['vite-spa'], occurrences: 1 },
      { fixture: 'nuxt-ssr', location: 'output', file: RUNTIME_FILES['nuxt-ssr'], occurrences: 1 },
      {
        fixture: 'nuxt-generate',
        location: 'output',
        file: RUNTIME_FILES['nuxt-generate'],
        occurrences: 1,
      },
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
    title: 'Vue reactive flag',
    framework: 'vue',
    origin: '@vue/reactivity (ReactiveFlags)',
    artifactKinds: ['script'],
    pattern: '__v_isReactive',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Vue-specific flag name.',
      attribution: 'ReactiveFlags.IS_REACTIVE in @vue/reactivity (constants.ts:19).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Libraries that integrate with Vue reactivity may contain the string; equal counts across fixtures suggest, but do not prove, that all occurrences come from Vue.',
    },
    classification: {
      category: 'runtime-required',
      rationale:
        'The reactivity system answers and checks this flag to tell reactive objects apart.',
      source: [
        {
          ...VUE,
          path: 'packages/reactivity/src/reactive.ts',
          line: 331,
          excerpt: 'return !!(value && (value as Target)[ReactiveFlags.IS_REACTIVE])',
          explanation: 'isReactive() reads the flag.',
        },
        {
          ...VUE,
          path: 'packages/reactivity/src/baseHandlers.ts',
          line: 60,
          excerpt: 'if (key === ReactiveFlags.IS_REACTIVE) {',
          explanation: 'Reactive proxies answer the flag.',
        },
      ],
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
    title: 'Vue runtime error reference URL',
    framework: 'vue',
    origin: '@vue/runtime-core (handleError)',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#runtime-',
    confidence: 'high',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Full URL on vuejs.org, including the #runtime- prefix.',
      attribution:
        'Production branch of handleError() in @vue/runtime-core (errorHandling.ts:127-129).',
      productionContext: 'Production-specific: development builds use error messages instead.',
      otherOrigins:
        'Unlikely: application code linking to the same documentation page is possible but was not found in the playgrounds.',
    },
    classification: {
      category: 'unclassified',
      rationale:
        'Passed to error handlers as error information. Not needed for normal operation as far as the source shows, and no supported option removes it from production builds. Removal is not functionally tested, which needs a browser.',
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
    title: 'Vue template compiler in the browser',
    framework: 'vue',
    origin: '@vue/compiler-core (createCompilerError)',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#compiler-',
    confidence: 'high',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Full URL on vuejs.org, including the #compiler- prefix.',
      attribution:
        'Production browser branch of createCompilerError() in @vue/compiler-core (errors.ts:31-33).',
      productionContext: 'Production-specific browser builds of the compiler.',
      otherOrigins:
        'Unlikely: application code linking to the same documentation page is possible but was not found in the playgrounds.',
    },
    classification: {
      category: 'unclassified',
      rationale:
        'The vite-spa fixture shows that precompiled templates leave out the compiler, but that is a different build approach, not a configuration change tested on the same application. No claim is made that it can be removed safely through configuration.',
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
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
      {
        fixture: 'vue-standalone',
        location: 'output',
        file: RUNTIME_FILES['vue-standalone'],
        occurrences: 1,
      },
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
    artifactKinds: ['script'],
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
    artifactKinds: ['script'],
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
    artifactKinds: ['script'],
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
