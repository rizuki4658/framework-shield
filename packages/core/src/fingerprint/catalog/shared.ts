import type { SeverityAssessment } from './evidence.js'

/** The default for framework fingerprints without a concrete, evidenced impact. */
export const IDENTIFIES_FRAMEWORK_ONLY: SeverityAssessment = {
  level: 'informational',
  rationale:
    'Identifies the framework only. No concrete security or operational impact is evidenced.',
}
