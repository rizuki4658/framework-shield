import type { ArtifactKind } from '../../build/artifact.js'
import type { Confidence, SeverityFor } from '../../types/classification.js'
import type { RuleId } from '../../types/rule.js'

/**
 * The technical role of a signature:
 *
 * - `runtime-required`: needed by runtime or hydration behavior in the tested
 *   configuration, shown by the framework code that reads it.
 * - `build-removable`: removable through supported configuration or build
 *   process without breaking functionality. Needs functional evidence.
 * - `development-residual`: a development artifact proven to remain in a
 *   production build.
 * - `unclassified`: a fingerprint without enough evidence for a category. Not
 *   an error; `categoryRationale` says why.
 */
type SignatureCategory =
  'runtime-required' | 'build-removable' | 'development-residual' | 'unclassified'

/**
 * Public metadata of a catalogued framework signature. The literal the
 * analyzer searches for is an implementation detail and not part of it.
 */
export interface FingerprintCatalogEntry {
  /** Stable kebab-case id. */
  readonly id: string
  /** Each signature has its own rule, `fingerprint/<id>`. */
  readonly ruleId: RuleId<'fingerprint'>
  readonly framework: 'vue' | 'nuxt'
  readonly title: string
  /** What a match reveals. */
  readonly description: string
  readonly artifactKinds: readonly ArtifactKind[]
  /** How strongly the evidence attributes the signature to the framework. */
  readonly confidence: Confidence
  readonly category: SignatureCategory
  readonly categoryRationale: string
  /** Default severity of its rule; independent of category and confidence. */
  readonly severity: SeverityFor<'fingerprint'>
  /** The option that changes the signature, with the default the evidence uses. */
  readonly configurable?: { readonly option: string; readonly defaultValue: string }
  /**
   * Framework versions of the production fixtures in which the signature was
   * observed. Not a supported version range: other versions are not verified,
   * which is not evidence that they differ.
   */
  readonly verifiedWith: Readonly<Partial<Record<'vue' | 'nuxt', string>>>
}

/** Internal: the public metadata plus the literal to search for. */
export interface CatalogSignature extends Omit<FingerprintCatalogEntry, 'ruleId'> {
  readonly pattern: string
}

// Source and build evidence for every entry lives in tests/fingerprint/evidence
// and is verified there; see docs/signatures.md.
export const CATALOG_SIGNATURES: readonly CatalogSignature[] = [
  {
    id: 'vue-app-container-property',
    title: 'Vue app container property',
    framework: 'vue',
    description:
      'Vue stores the application instance on its mount container as the __vue_app__ property.',
    artifactKinds: ['script'],
    pattern: '__vue_app__',
    confidence: 'medium',
    category: 'unclassified',
    categoryRationale:
      'Set unconditionally by app.mount() and deleted by app.unmount(). No production code path that depends on it was identified, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-app-container-attribute',
    title: 'Vue app container attribute',
    framework: 'vue',
    description: 'Vue marks the mount container with an empty data-v-app attribute.',
    artifactKinds: ['script'],
    pattern: 'data-v-app',
    confidence: 'medium',
    category: 'unclassified',
    categoryRationale:
      'Set unconditionally by app.mount(). No production code path in Vue that reads it was identified, application CSS may select it, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-global-flag',
    title: 'Vue global flag',
    framework: 'vue',
    description: 'Vue sets the global __VUE__ flag to true when it creates a renderer.',
    artifactKinds: ['script'],
    pattern: '__VUE__',
    confidence: 'medium',
    category: 'unclassified',
    categoryRationale:
      'Set unconditionally by createRenderer(). It is read only under a devtools check that is off in the fixtures, and no supported option removes it. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-instance-setters-global',
    title: 'Vue instance setters global',
    framework: 'vue',
    description:
      'Vue registers a global __VUE_INSTANCE_SETTERS__ array to share the current component instance between copies of Vue.',
    artifactKinds: ['script'],
    pattern: '__VUE_INSTANCE_SETTERS__',
    confidence: 'high',
    category: 'runtime-required',
    categoryRationale:
      'Vue tracks the current component instance through setters stored under this global key, on every component setup.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-reactive-flag',
    title: 'Vue reactive flag',
    framework: 'vue',
    description: 'Vue reactivity marks reactive objects with the __v_isReactive flag.',
    artifactKinds: ['script'],
    pattern: '__v_isReactive',
    confidence: 'medium',
    category: 'runtime-required',
    categoryRationale:
      'The reactivity system answers and checks this flag to tell reactive objects apart.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-runtime-error-reference',
    title: 'Vue runtime error reference URL',
    framework: 'vue',
    description:
      'Vue production builds refer to runtime errors by a vuejs.org error reference URL instead of a message.',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#runtime-',
    confidence: 'high',
    category: 'unclassified',
    categoryRationale:
      'Passed to error handlers as error information. Not needed for normal operation as far as the source shows, and no supported option removes it from production builds. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-compiler-error-reference',
    title: 'Vue template compiler in the browser',
    framework: 'vue',
    description:
      'The Vue template compiler is shipped to the browser, which happens with the full (runtime + compiler) build.',
    artifactKinds: ['script'],
    pattern: 'https://vuejs.org/error-reference/#compiler-',
    confidence: 'high',
    category: 'unclassified',
    categoryRationale:
      'The vite-spa fixture shows that precompiled templates leave out the compiler, but that is a different build approach, not a configuration change tested on the same application. No claim is made that it can be removed safely through configuration.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47' },
  },
  {
    id: 'nuxt-payload-global',
    title: 'Nuxt payload global',
    framework: 'nuxt',
    description:
      'The Nuxt client reads its payload and runtime config from the global window.__NUXT__.',
    artifactKinds: ['script'],
    pattern: '__NUXT__',
    confidence: 'medium',
    category: 'runtime-required',
    categoryRationale: 'The Nuxt client reads its payload and runtime config from window.__NUXT__.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-data-element-id',
    title: 'Nuxt payload element lookup',
    framework: 'nuxt',
    description: 'The Nuxt client looks up its serialized payload in the __NUXT_DATA__ element.',
    artifactKinds: ['script'],
    pattern: '__NUXT_DATA__',
    confidence: 'medium',
    category: 'runtime-required',
    categoryRationale:
      'The Nuxt client parses its payload from the element with this id (single app).',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-app-context-global',
    title: 'Nuxt app context global',
    framework: 'nuxt',
    description: 'The Nuxt client keeps its app contexts in the global __nuxt_app_ctx__ object.',
    artifactKinds: ['script'],
    pattern: '__nuxt_app_ctx__',
    confidence: 'high',
    category: 'runtime-required',
    categoryRationale: 'The Nuxt client keeps every app context in this global object.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-root-element',
    title: 'Nuxt root element',
    framework: 'nuxt',
    description: 'The Nuxt application root element with its default id.',
    artifactKinds: ['html'],
    pattern: 'id="__nuxt"',
    confidence: 'high',
    category: 'unclassified',
    categoryRationale:
      'With the default configuration the client mounts into #__nuxt, and app.rootId changes the id. Neither runtime-required nor build-removable is established without a functional test. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    configurable: { option: 'app.rootId', defaultValue: '__nuxt' },
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-teleport-element',
    title: 'Nuxt teleport element',
    framework: 'nuxt',
    description: 'The Nuxt teleport target element with its default id.',
    artifactKinds: ['html'],
    pattern: 'id="teleports"',
    confidence: 'low',
    category: 'unclassified',
    categoryRationale:
      'app.teleportId changes or disables the element, but removal without breaking teleports is not established. Removal is not functionally tested, which needs a browser.',
    severity: 'informational',
    configurable: { option: 'app.teleportId', defaultValue: 'teleports' },
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-inline-config-script',
    title: 'Nuxt inline config script',
    framework: 'nuxt',
    description: 'Nuxt inlines the public runtime config into window.__NUXT__.config.',
    artifactKinds: ['html'],
    pattern: 'window.__NUXT__.config=',
    confidence: 'high',
    category: 'runtime-required',
    categoryRationale:
      'The Nuxt client reads window.__NUXT__, including the inlined config, when it creates the app.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-payload-element',
    title: 'Nuxt payload element',
    framework: 'nuxt',
    description: 'The Nuxt payload <script> element with id __NUXT_DATA__.',
    artifactKinds: ['html'],
    pattern: 'id="__NUXT_DATA__"',
    confidence: 'high',
    category: 'runtime-required',
    categoryRationale: 'The Nuxt client parses its payload from this element (single app).',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'nuxt-entry-import-map',
    title: 'Nuxt entry import map',
    framework: 'nuxt',
    description: 'Nuxt pins the #entry specifier to the hashed entry chunk with an import map.',
    artifactKinds: ['html'],
    pattern: '{"imports":{"#entry":',
    confidence: 'medium',
    category: 'runtime-required',
    categoryRationale:
      'Every non-entry chunk imports the bare specifier #entry, which a browser resolves only through an import map. Established from the build output and the import map rules of browsers, not tested in a browser.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
  {
    id: 'vue-ssr-fragment-marker',
    title: 'Vue SSR fragment marker',
    framework: 'vue',
    description: 'Vue server-side rendering marks fragments with <!--[--> and <!--]--> comments.',
    artifactKinds: ['html'],
    pattern: '<!--[-->',
    confidence: 'medium',
    category: 'runtime-required',
    categoryRationale: 'Client hydration recognizes server-rendered fragments by these comments.',
    severity: 'informational',
    verifiedWith: { vue: '3.5.47', nuxt: '4.7.1' },
  },
]

export function catalogRuleId(signature: { readonly id: string }): RuleId<'fingerprint'> {
  return `fingerprint/${signature.id}`
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
    Object.freeze(value)
  }
  return value
}

/** Public metadata of every catalogued signature, in catalog order. */
export const FINGERPRINT_CATALOG: readonly FingerprintCatalogEntry[] = deepFreeze(
  CATALOG_SIGNATURES.map((signature): FingerprintCatalogEntry => ({
    id: signature.id,
    ruleId: catalogRuleId(signature),
    framework: signature.framework,
    title: signature.title,
    description: signature.description,
    artifactKinds: [...signature.artifactKinds],
    confidence: signature.confidence,
    category: signature.category,
    categoryRationale: signature.categoryRationale,
    severity: signature.severity,
    ...(signature.configurable === undefined
      ? {}
      : { configurable: { ...signature.configurable } }),
    verifiedWith: { ...signature.verifiedWith },
  })),
)
