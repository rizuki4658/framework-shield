// Default production settings on purpose: the fixtures show what a project
// gets without extra configuration. Only development tooling is disabled, and
// the build id is fixed because Nuxt otherwise generates a random UUID per
// build, which would change the fixtures on every regeneration.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  buildId: 'fixture',
  devtools: { enabled: false },
  telemetry: false,
})
