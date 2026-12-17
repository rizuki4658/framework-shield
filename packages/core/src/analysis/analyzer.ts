import type { BuildContext } from '../build/context.js'
import type { ResolvedConfig } from '../config/config.js'
import type { Diagnostic, Finding } from '../types/finding.js'
import type { RuleMetadata } from '../types/rule.js'

/** Read-only input given to every analyzer. */
export interface AnalyzerContext {
  readonly build: BuildContext
  readonly config: ResolvedConfig
}

export interface AnalyzerOutput {
  readonly findings: readonly Finding[]
  readonly diagnostics?: readonly Diagnostic[]
}

export interface Analyzer {
  /** Stable kebab-case id, unique within a registry, e.g. `source-maps`. */
  readonly id: string
  /**
   * A failed required analyzer makes the audit `incomplete`, which fails the
   * build. A failed optional analyzer is reported but does not fail the build.
   */
  readonly required: boolean
  /** Every rule this analyzer may report. Findings for any other rule are a contract violation. */
  readonly rules: readonly RuleMetadata[]
  analyze(context: AnalyzerContext): Promise<AnalyzerOutput>
}
