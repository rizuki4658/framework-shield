import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Fails the build on medium or more severe findings, such as a source map left
// in the output, and writes the report for the CI job to keep.
export default defineConfig({
  plugins: [
    frameworkShield({
      sourceMaps: 'forbid',
      failOn: 'medium',
      report: { json: 'reports/framework-shield.json' },
    }),
  ],
})
