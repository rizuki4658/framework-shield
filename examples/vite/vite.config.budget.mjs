import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

// Fails the build when the gzip size of the scripts or of the whole output is
// over budget. Budget findings are medium, so failOn must be medium or lower.
export default defineConfig({
  plugins: [
    frameworkShield({
      failOn: 'medium',
      budgets: {
        compression: 'gzip',
        script: { total: 10_000 },
        all: { total: 20_000 },
      },
    }),
  ],
})
