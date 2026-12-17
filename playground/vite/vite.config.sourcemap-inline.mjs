import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config.mjs'

// Fixture variant: the default configuration plus build.sourcemap: 'inline'.
export default mergeConfig(
  base,
  defineConfig({ build: { sourcemap: 'inline', outDir: 'dist-variants/sourcemap-inline' } }),
)
