import type { EvidenceRecord, FixtureAbsence } from './evidence.js'
import { IDENTIFIES_FRAMEWORK_ONLY } from './shared.js'

const NUXT = { repository: 'nuxt/nuxt', ref: 'v4.7.1' } as const

// The Nuxt client runtime is bundled into the entry chunk of each Nuxt fixture.
const ENTRY_FILES = {
  'nuxt-ssr': '_nuxt/BoL-GTdy.js',
  'nuxt-generate': '_nuxt/ozj05Xx0.js',
} as const

function observedInNuxt(occurrences: number): EvidenceRecord['observed'] {
  return [
    { fixture: 'nuxt-ssr', location: 'output', file: ENTRY_FILES['nuxt-ssr'], occurrences },
    {
      fixture: 'nuxt-generate',
      location: 'output',
      file: ENTRY_FILES['nuxt-generate'],
      occurrences,
    },
  ]
}

const NOT_NUXT: readonly FixtureAbsence[] = [
  { fixture: 'vue-standalone', reason: 'Not a Nuxt application.' },
  { fixture: 'vite-spa', reason: 'Not a Nuxt application.' },
]

export const NUXT_SIGNATURES: readonly EvidenceRecord[] = [
  {
    id: 'nuxt-payload-global',
    title: 'Nuxt payload global',
    framework: 'nuxt',
    origin: 'nuxt (app runtime)',
    artifactKinds: ['script'],
    pattern: '__NUXT__',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Nuxt-specific global name.',
      attribution: 'Read by the Nuxt client runtime (nuxt.ts:329, entry.ts:67, payload.ts:302).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Plausible, not observed: code that detects frameworks, such as multi-framework monitoring, analytics, or testing SDKs, may check this identifier and be bundled into sites that do not use Nuxt. Nuxt modules and application code may also read it.',
    },
    classification: {
      category: 'runtime-required',
      rationale: 'The Nuxt client reads its payload and runtime config from window.__NUXT__.',
      source: [
        {
          ...NUXT,
          path: 'packages/nuxt/src/app/nuxt.ts',
          line: 329,
          excerpt: 'const __NUXT__ = multiApp ? window.__NUXT__?.[nuxtApp._id] : window.__NUXT__',
          explanation: 'createNuxtApp() copies it into the payload.',
        },
        {
          ...NUXT,
          path: 'packages/nuxt/src/app/composables/payload.ts',
          line: 302,
          excerpt: 'window.__NUXT__',
          explanation: 'getNuxtClientPayload() merges it into the payload.',
        },
      ],
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
    description:
      'The Nuxt client reads its payload and runtime config from the global window.__NUXT__.',
    source: [
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/nuxt.ts',
        line: 329,
        excerpt: 'const __NUXT__ = multiApp ? window.__NUXT__?.[nuxtApp._id] : window.__NUXT__',
        explanation: 'createNuxtApp() copies window.__NUXT__ into the payload on the client.',
      },
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/entry.ts',
        line: 67,
        excerpt: 'window.__NUXT__',
        explanation: 'The client entry checks window.__NUXT__ to detect server rendering.',
      },
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/composables/payload.ts',
        line: 302,
        excerpt: 'window.__NUXT__',
        explanation: 'getNuxtClientPayload() merges window.__NUXT__ into the parsed payload.',
      },
    ],
    observed: observedInNuxt(5),
    notObserved: NOT_NUXT,
    limitations: [
      'The literal also matches window?.__NUXT__ and other forms; occurrences are not mapped one ' +
        'to one to source lines.',
      'The inline <script> that defines window.__NUXT__ in HTML is analyzed in STEP 3.',
    ],
  },
  {
    id: 'nuxt-data-element-id',
    title: 'Nuxt payload element lookup',
    framework: 'nuxt',
    origin: 'nuxt (app runtime)',
    artifactKinds: ['script'],
    pattern: '__NUXT_DATA__',
    confidence: 'medium',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Nuxt-specific element id.',
      attribution: 'Looked up by the Nuxt client runtime (entry.ts:68, payload.ts:287).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'Plausible, not observed: code that detects frameworks, such as multi-framework monitoring, analytics, or testing SDKs, may check this identifier and be bundled into sites that do not use Nuxt.',
    },
    classification: {
      category: 'runtime-required',
      rationale: 'The Nuxt client parses its payload from the element with this id (single app).',
      source: [
        {
          ...NUXT,
          path: 'packages/nuxt/src/app/composables/payload.ts',
          line: 287,
          excerpt: "document.getElementById('__NUXT_DATA__')",
          explanation: 'getNuxtClientPayload() reads the payload element.',
        },
      ],
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
    description: 'The Nuxt client looks up its serialized payload in the __NUXT_DATA__ element.',
    source: [
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/entry.ts',
        line: 68,
        excerpt: "document.getElementById('__NUXT_DATA__')",
        explanation: 'The client entry reads the data-ssr flag of the payload element.',
      },
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/composables/payload.ts',
        line: 287,
        excerpt: "document.getElementById('__NUXT_DATA__')",
        explanation: 'getNuxtClientPayload() parses the payload from the element.',
      },
    ],
    observed: observedInNuxt(2),
    notObserved: NOT_NUXT,
    limitations: [
      'With multiple Nuxt apps on one page (multiApp), Nuxt selects the element by ' +
        'data-nuxt-data instead; that configuration has no fixture.',
    ],
  },
  {
    id: 'nuxt-app-context-global',
    title: 'Nuxt app context global',
    framework: 'nuxt',
    origin: 'nuxt (app runtime context)',
    artifactKinds: ['script'],
    pattern: '__nuxt_app_ctx__',
    confidence: 'high',
    confidenceAssessment: {
      status: 'assessed',
      uniqueness: 'Long, Nuxt-specific global key.',
      attribution: 'Created by the Nuxt client runtime context module (internal/context.ts:15).',
      productionContext:
        'Not production-specific: the cited source has no development-only check (there is no development fixture to confirm).',
      otherOrigins:
        'No other origin known: it is internal state of the Nuxt runtime, not a detection target.',
    },
    classification: {
      category: 'runtime-required',
      rationale: 'The Nuxt client keeps every app context in this global object.',
      source: [
        {
          ...NUXT,
          path: 'packages/nuxt/src/app/internal/context.ts',
          line: 15,
          excerpt: '.__nuxt_app_ctx__ ||= {}',
          explanation: 'The contexts are stored on globalThis under this key.',
        },
        {
          ...NUXT,
          path: 'packages/nuxt/src/app/internal/context.ts',
          line: 19,
          excerpt: 'return clientContexts[key] ||=',
          explanation: 'getClientContext() reads and creates contexts there.',
        },
      ],
    },
    severity: IDENTIFIES_FRAMEWORK_ONLY,
    description: 'The Nuxt client keeps its app contexts in the global __nuxt_app_ctx__ object.',
    source: [
      {
        ...NUXT,
        path: 'packages/nuxt/src/app/internal/context.ts',
        line: 15,
        excerpt: '.__nuxt_app_ctx__ ||= {}',
        explanation: 'Module-level code that creates the global on the client.',
      },
    ],
    observed: observedInNuxt(1),
    notObserved: NOT_NUXT,
    limitations: [],
  },
]
