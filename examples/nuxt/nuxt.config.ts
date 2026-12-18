// Three configurations of the Framework Shield module, chosen with --envName:
// `nuxi build` (basic), `nuxi build --envName ci`, and `nuxi build --envName budget`.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
  // /about is prerendered by `nuxi build` too, so its HTML is in the public output.
  routeRules: { '/about': { prerender: true } },
  $env: {
    // Fails the build on medium or more severe findings, such as a source map
    // left in the output, and writes the report for the CI job to keep.
    ci: {
      frameworkShield: {
        sourceMaps: 'forbid',
        failOn: 'medium',
        report: { json: 'reports/framework-shield.json' },
      },
    },
    // Fails the build when the gzip size of the scripts or of the whole public
    // output is over budget. Budget findings are medium, so failOn must be
    // medium or lower.
    budget: {
      frameworkShield: {
        failOn: 'medium',
        budgets: {
          compression: 'gzip',
          script: { total: 100_000 },
          all: { total: 150_000 },
        },
      },
    },
  },
})
