import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Default production settings on purpose: the fixture shows what a project
// gets without extra configuration.
export default defineConfig({
  plugins: [vue()],
})
