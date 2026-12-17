import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config.mjs'

// Fixture variant: the default configuration plus build.sourcemap: 'hidden'.
export default mergeConfig(
  base,
  defineConfig({ build: { sourcemap: 'hidden', outDir: 'dist-variants/sourcemap-hidden' } }),
)
