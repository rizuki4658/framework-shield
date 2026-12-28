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
    // `pnpm test:coverage`: the package sources that the tests load in this
    // process. Child processes (the CLI bin, Vite and Nuxt builds) and the
    // built dist/ files are not measured. The thresholds are the minimum agreed at
    // the end of Phase 8, just below the measured totals (docs/quality.md).
    coverage: {
      provider: 'v8',
      allowExternal: true,
      include: [fromRoot('packages/*/src/**/*.ts')],
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 97, branches: 93, functions: 98, statements: 97 },
    },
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
        // The reports of the fixtures against committed golden files.
        // `pnpm golden:update` rewrites them.
        resolve: { alias: sourceAliases },
        test: { name: 'golden', include: ['golden/**/*.test.ts'] },
      },
      {
        // Hostile build output and privacy across Core, Vite, Nuxt, and the
        // CLI (the built bin). Phase 8 STEP 3.
        resolve: { alias: sourceAliases },
        test: { name: 'security', include: ['security/**/*.test.ts'] },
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
