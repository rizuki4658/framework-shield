// Fails when the gzip size of the scripts or of the whole output is over
// budget. Budget findings are medium, so failOn must be medium or lower.
export default {
  failOn: 'medium',
  budgets: {
    compression: 'gzip',
    script: { total: 10_000 },
    all: { total: 20_000 },
  },
}
