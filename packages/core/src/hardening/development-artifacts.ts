import type { Analyzer, AnalyzerContext } from '../analysis/analyzer.js'
import type { Confidence } from '../types/classification.js'
import type { Evidence, Finding } from '../types/finding.js'
import type { RuleMetadata } from '../types/rule.js'

const DEVELOPMENT_ARTIFACT_ANALYZER_ID = 'development-artifacts'

const RULES = {
  developmentBuild: {
    id: 'hardening/vue-development-build',
    pillar: 'hardening',
    title: 'Vue development build',
    description:
      'An artifact contains the Vue development build, which includes development-only code ' +
      'such as the HMR runtime and warnings.',
    defaultSeverity: 'medium',
  },
  prodDevtools: {
    id: 'hardening/vue-prod-devtools',
    pillar: 'hardening',
    title: 'Vue devtools hook in a production build',
    description:
      'A production artifact contains the Vue devtools integration hook, which Vue only ' +
      'includes when production devtools support is enabled.',
    defaultSeverity: 'medium',
  },
} as const satisfies Record<string, RuleMetadata>

// Literals from the Vue source (vuejs/core v3.5.47); see docs/development-artifacts.md.
/** Defined only under __DEV__ (runtime-core hmr.ts). The primary indicator. */
const HMR_RUNTIME = '__VUE_HMR_RUNTIME__'
/** Prefix of development warnings (runtime-core warning.ts); `warn` is a no-op in production. */
const VUE_WARN = '[Vue warn]'
/** Logged by development global builds only (vue dev.ts). Supplementary evidence. */
const DEVELOPMENT_BANNER = 'You are running a development build of Vue'
/** Read only under __DEV__ || __FEATURE_PROD_DEVTOOLS__ (runtime-core renderer.ts). */
const DEVTOOLS_HOOK = '__VUE_DEVTOOLS_GLOBAL_HOOK__'
/** Defined on elements under the same condition as the hook (runtime-core renderer.ts). */
const PARENT_COMPONENT = '__vueParentComponent'

export interface CreateDevelopmentArtifactAnalyzerOptions {
  /**
   * Whether a failure of the analyzer makes the audit incomplete. Default:
   * `true`, like every Production Hardening check.
   */
  readonly required?: boolean
}

function count(text: string, literal: string): number {
  let total = 0
  for (let i = text.indexOf(literal); i !== -1; i = text.indexOf(literal, i + literal.length)) {
    total += 1
  }
  return total
}

function measurement(metric: string, value: number): Evidence {
  return { kind: 'measurement', metric, value, unit: 'count' }
}

function developmentBuildFinding(path: string, hmr: number, warn: number, banner: number): Finding {
  // [Vue warn] alone can be an ordinary string in application or dependency
  // code, so only the HMR runtime gives high confidence.
  const confidence: Confidence = hmr > 0 ? 'high' : 'medium'
  const indicators = [
    ...(hmr > 0 ? ['the HMR runtime'] : []),
    ...(warn > 0 ? ['development warnings'] : []),
    ...(banner > 0 ? ['the development build notice'] : []),
  ]
  return {
    ruleId: RULES.developmentBuild.id,
    pillar: 'hardening',
    severity: RULES.developmentBuild.defaultSeverity,
    confidence,
    message:
      `"${path}" contains the Vue development build (${indicators.join(', ')}).` +
      (hmr === 0
        ? ' Only the warning prefix was found, which can also occur as an ordinary string.'
        : ''),
    location: { file: path },
    evidence: [
      measurement('hmr-runtime-references', hmr),
      measurement('vue-warn-references', warn),
      measurement('development-build-notices', banner),
    ],
  }
}

function prodDevtoolsFinding(path: string, hook: number, parent: number): Finding {
  // The hook alone can come from devtools integration code of a library; the
  // element property is defined by Vue under the same condition.
  const confidence: Confidence = parent > 0 ? 'high' : 'medium'
  return {
    ruleId: RULES.prodDevtools.id,
    pillar: 'hardening',
    severity: RULES.prodDevtools.defaultSeverity,
    confidence,
    message:
      `"${path}" contains the Vue devtools integration hook in a production build. This shows ` +
      'production devtools support is built in, not that anyone uses Vue Devtools.',
    location: { file: path },
    evidence: [
      measurement('devtools-hook-references', hook),
      measurement('parent-component-references', parent),
    ],
  }
}

async function analyze({ build }: AnalyzerContext) {
  const findings: Finding[] = []
  for (const artifact of build.artifacts.filter((a) => a.kind === 'script')) {
    const text = await build.readText(artifact.path)
    const hmr = count(text, HMR_RUNTIME)
    const warn = count(text, VUE_WARN)
    if (hmr > 0 || warn > 0) {
      findings.push(
        developmentBuildFinding(artifact.path, hmr, warn, count(text, DEVELOPMENT_BANNER)),
      )
      // A development build always contains the devtools hook; it is not a
      // production devtools setting, so the other rule does not apply.
      continue
    }
    const hook = count(text, DEVTOOLS_HOOK)
    if (hook > 0) {
      findings.push(prodDevtoolsFinding(artifact.path, hook, count(text, PARENT_COMPONENT)))
    }
  }
  return { findings }
}

/**
 * Creates the Production Hardening analyzer for development artifacts of Vue:
 * a Vue development build, and the Vue devtools hook in a production build.
 * It analyzes the build output only: it cannot tell what is deployed.
 */
export function createDevelopmentArtifactAnalyzer(
  options: CreateDevelopmentArtifactAnalyzerOptions = {},
): Analyzer {
  return Object.freeze({
    id: DEVELOPMENT_ARTIFACT_ANALYZER_ID,
    required: options.required ?? true,
    rules: Object.freeze(Object.values(RULES)),
    analyze,
  })
}
