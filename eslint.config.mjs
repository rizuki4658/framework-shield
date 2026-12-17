// @ts-check
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import nodePlugin from 'eslint-plugin-n'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/.nuxt/**',
      '**/.output/**',
      '**/.turbo/**',
      // Production build output kept byte for byte as test fixtures.
      'tests/fingerprint/fixtures/**',
    ],
  },

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        // Resolves the nearest tsconfig.json for each file (per package).
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Second guard for Node.js runtime compatibility, on top of tsconfig `lib`
  // and @types/node. The supported version is read from the `engines` field
  // of the nearest package.json, so core/cli are checked against >=14.18.0
  // and adapters against ^20.19.0 || >=22.12.0.
  {
    files: ['packages/*/src/**/*.ts'],
    plugins: { n: nodePlugin },
    rules: {
      'n/no-unsupported-features/node-builtins': 'error',
      'n/no-unsupported-features/es-builtins': 'error',
    },
  },

  // The runtime smoke test executes on every Node.js version that core/cli
  // support, so it must itself stay compatible with the oldest one.
  {
    files: ['tests/smoke/**/*.mjs'],
    plugins: { n: nodePlugin },
    settings: { n: { version: '>=14.18.0' } },
    rules: {
      'n/no-unsupported-features/node-builtins': 'error',
      'n/no-unsupported-features/es-builtins': 'error',
      'n/no-unsupported-features/es-syntax': 'error',
    },
  },

  // Plain JavaScript files (e.g. this config) are not part of any tsconfig.
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: globals.node,
    },
  },
)
