// Facts about the fixture builds themselves, as opposed to catalog signatures.
// Their source evidence is verified by `pnpm evidence:verify` like the catalog.
import type { SourceEvidence } from '../../packages/core/src/fingerprint/catalog/index.js'

/**
 * Why no fixture contains source maps: the playgrounds use the default
 * settings, and the defaults disable public source maps in production.
 */
export const SOURCE_MAP_DEFAULTS: readonly SourceEvidence[] = [
  {
    repository: 'vitejs/vite',
    ref: 'v8.4.4',
    path: 'packages/vite/src/node/build.ts',
    line: 401,
    excerpt: 'sourcemap: false,',
    explanation: 'build.sourcemap defaults to false, so vite-spa emits no source maps.',
  },
  {
    repository: 'nuxt/nuxt',
    ref: 'v4.7.1',
    path: 'packages/schema/src/config/build.ts',
    line: 34,
    excerpt: "client: await get('dev'),",
    explanation:
      'Client source maps default to the dev flag, which is false for nuxt build and nuxt ' +
      'generate, so the public output has no source maps.',
  },
  {
    repository: 'nuxt/nuxt',
    ref: 'v4.7.1',
    path: 'packages/schema/src/config/build.ts',
    line: 33,
    excerpt: 'server: true,',
    explanation:
      'Server source maps are enabled by default. They are written to .output/server, which ' +
      'is not served to browsers and not part of the fixtures.',
  },
]
