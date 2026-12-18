import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const fromRoot = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

// Unit and fingerprint tests import package sources directly for fast feedback
// without a rebuild. Integration tests resolve packages through their
// package.json `exports`, i.e. against the built dist/ that users receive.
const sourceAliases = [
  { find: /^@framework-shield\/core$/, replacement: fromRoot('packages/core/src/index.ts') },
  { find: /^@framework-shield\/vite$/, replacement: fromRoot('packages/vite/src/index.ts') },
  { find: /^@framework-shield\/nuxt$/, replacement: fromRoot('packages/nuxt/src/index.ts') },
]

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: sourceAliases },
        test: { name: 'unit', include: ['unit/**/*.test.ts'] },
      },
      {
        resolve: { alias: sourceAliases },
        test: { name: 'fingerprint', include: ['fingerprint/**/*.test.ts'] },
      },
      {
        resolve: { alias: sourceAliases },
        test: { name: 'hardening', include: ['hardening/**/*.test.ts'] },
      },
      {
        resolve: { alias: sourceAliases },
        test: { name: 'performance', include: ['performance/**/*.test.ts'] },
      },
      {
        test: { name: 'integration', include: ['integration/**/*.test.ts'] },
      },
      {
        // Real Vite and Nuxt builds of the examples and of the documentation's
        // configurations, against the built packages of the workspace.
        test: { name: 'examples', include: ['examples/**/*.test.ts'] },
      },
    ],
  },
})
