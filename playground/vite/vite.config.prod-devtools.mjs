import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Fixture variant: the default configuration with Vue devtools enabled in
// production through @vitejs/plugin-vue's features.prodDevtools option. The
// plugin is created here because its options cannot be merged into the base
// configuration's plugin instance.
export default defineConfig({
  plugins: [vue({ features: { prodDevtools: true } })],
  build: { outDir: 'dist-variants/prod-devtools' },
})
