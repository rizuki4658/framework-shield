import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config.mjs'

// Fixture variant: the default configuration plus build.sourcemap: true.
export default mergeConfig(
  base,
  defineConfig({ build: { sourcemap: true, outDir: 'dist-variants/sourcemap' } }),
)
