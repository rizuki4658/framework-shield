import { createFrameworkFingerprintAnalyzer } from '../fingerprint/catalog/analyzer.js'
import { createDevelopmentArtifactAnalyzer } from '../hardening/development-artifacts.js'
import { createMetadataAnalyzer } from '../hardening/metadata.js'
import { createSourceMapAnalyzer } from '../hardening/source-maps.js'
import { createBudgetAnalyzer } from '../performance/budgets.js'
import { createAnalyzerRegistry } from './registry.js'
import type { AnalyzerRegistry } from './registry.js'

/**
 * The analyzers every Framework Shield audit runs, each with its default
 * `required`: framework fingerprints (optional), source maps, development
 * artifacts, and budgets (required), and metadata comments (optional). The
 * adapters and the CLI use it, so they audit the same way.
 */
export function createDefaultAnalyzerRegistry(): AnalyzerRegistry {
  return createAnalyzerRegistry([
    createFrameworkFingerprintAnalyzer(),
    createSourceMapAnalyzer(),
    createDevelopmentArtifactAnalyzer(),
    createBudgetAnalyzer(),
    createMetadataAnalyzer(),
  ])
}
