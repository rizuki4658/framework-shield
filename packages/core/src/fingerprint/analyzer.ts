import type { Analyzer } from '../analysis/analyzer.js'
import { ARTIFACT_KINDS } from '../build/artifact.js'
import { isConfidence } from '../types/classification.js'
import type { Evidence, Finding, Remediation, SnippetEvidence } from '../types/finding.js'
import { locate, scanLiteral, snippetAt } from './match.js'
import type { FingerprintRule, FingerprintSignature } from './signature.js'

/** Maximum snippet evidences per finding. Counts always cover every occurrence. */
export const MAX_FINGERPRINT_SNIPPETS = 5

const SIGNATURE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const RUNTIME_REQUIRED_REMEDIATION: Remediation = Object.freeze({
  summary:
    'The application needs this signature at runtime. Do not remove it; removing it would ' +
    'break the application. Reported for awareness only.',
  safety: 'unsafe',
})

export interface CreateFingerprintAnalyzerOptions {
  /** Stable kebab-case analyzer id, e.g. `vue-fingerprint`. */
  readonly id: string
  /** See `Analyzer.required`. Decided per analyzer; there is no default. */
  readonly required: boolean
  /** Every rule the signatures report. Each rule must be used by at least one signature. */
  readonly rules: readonly FingerprintRule[]
  /** Reported in this order. */
  readonly signatures: readonly FingerprintSignature[]
}

function isArtifactKind(value: unknown): boolean {
  return ARTIFACT_KINDS.some((kind) => kind === value)
}

// Re-checks what the types already guarantee, for catalogs written in plain
// JavaScript. Fields are read as `unknown`, because the types cannot be trusted.
function signatureProblems(
  signature: FingerprintSignature,
  ruleIds: ReadonlySet<string>,
): string[] {
  const {
    id,
    ruleId,
    pattern,
    artifactKinds,
    confidence,
    runtimeRequired,
    remediation,
  }: Readonly<Record<string, unknown>> = { ...signature }
  const name = `signature ${JSON.stringify(id)}`
  const problems: string[] = []
  if (typeof id !== 'string' || !SIGNATURE_ID_PATTERN.test(id)) {
    problems.push(`${name}: id must be kebab-case`)
  }
  if (typeof ruleId !== 'string' || !ruleIds.has(ruleId)) {
    problems.push(`${name}: rule ${JSON.stringify(ruleId)} is not declared`)
  }
  if (typeof pattern !== 'string' || pattern.length === 0) {
    problems.push(`${name}: pattern must be a non-empty string`)
  }
  if (
    !Array.isArray(artifactKinds) ||
    artifactKinds.length === 0 ||
    !artifactKinds.every(isArtifactKind)
  ) {
    problems.push(`${name}: artifactKinds must be a non-empty list of artifact kinds`)
  }
  if (!isConfidence(confidence)) {
    problems.push(`${name}: confidence ${JSON.stringify(confidence)} is invalid`)
  }
  if (typeof runtimeRequired !== 'boolean') {
    problems.push(`${name}: runtimeRequired must be a boolean`)
  } else if (runtimeRequired && remediation !== undefined) {
    problems.push(`${name}: a runtime-required signature cannot have a remediation`)
  }
  return problems
}

function validate(options: CreateFingerprintAnalyzerOptions): void {
  const problems: string[] = []

  const ruleIds = new Set<string>()
  for (const rule of options.rules) {
    const { pillar }: Readonly<Record<string, unknown>> = { ...rule }
    if (pillar !== 'fingerprint') {
      problems.push(`rule ${JSON.stringify(rule.id)} is not a fingerprint rule`)
    } else if (ruleIds.has(rule.id)) {
      problems.push(`duplicate rule id "${rule.id}"`)
    }
    ruleIds.add(rule.id)
  }

  if (options.signatures.length === 0) {
    problems.push('no signatures')
  }
  const signatureIds = new Set<string>()
  const usedRuleIds = new Set<string>()
  for (const signature of options.signatures) {
    if (signatureIds.has(signature.id)) {
      problems.push(`duplicate signature id ${JSON.stringify(signature.id)}`)
    }
    signatureIds.add(signature.id)
    usedRuleIds.add(signature.ruleId)
    problems.push(...signatureProblems(signature, ruleIds))
  }
  for (const ruleId of ruleIds) {
    if (!usedRuleIds.has(ruleId)) {
      problems.push(`rule "${ruleId}" is not used by any signature`)
    }
  }

  if (problems.length > 0) {
    throw new Error(
      [
        `Invalid fingerprint analyzer ${JSON.stringify(options.id)}:`,
        ...problems.map((p) => `  - ${p}`),
      ].join('\n'),
    )
  }
}

interface Sample {
  /** 0 for the first occurrence in a file, 1 for the second, and so on. */
  readonly rank: number
  readonly evidence: SnippetEvidence
}

interface Tally {
  files: number
  occurrences: number
  /** The best samples so far, ordered by rank, then path. */
  samples: Sample[]
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

function toFinding(signature: FingerprintSignature, rule: FingerprintRule, tally: Tally): Finding {
  const evidence: Evidence[] = [
    { kind: 'measurement', metric: 'files', value: tally.files, unit: 'count' },
    { kind: 'measurement', metric: 'occurrences', value: tally.occurrences, unit: 'count' },
    ...tally.samples.map((sample) => sample.evidence),
  ]
  const remediation = signature.runtimeRequired
    ? RUNTIME_REQUIRED_REMEDIATION
    : signature.remediation
  return {
    ruleId: signature.ruleId,
    pillar: 'fingerprint',
    severity: rule.defaultSeverity,
    confidence: signature.confidence,
    message:
      `Signature "${signature.id}": ${signature.description} ` +
      `Found ${plural(tally.occurrences, 'occurrence')} in ${plural(tally.files, 'file')}.`,
    evidence,
    ...(remediation === undefined ? {} : { remediation }),
  }
}

/**
 * Creates an analyzer that searches build artifacts for literal signatures.
 * Each matched signature yields one finding for the whole build, with file
 * and occurrence counts and up to {@link MAX_FINGERPRINT_SNIPPETS} redacted
 * snippets. Snippets prefer distinct files: first occurrences in path order,
 * then second occurrences, and so on, so the order is stable across builds.
 *
 * @throws {Error} listing every problem in the options, e.g. a signature
 *   whose rule is not declared. These are programming errors, so they fail at
 *   initialization.
 */
export function createFingerprintAnalyzer(options: CreateFingerprintAnalyzerOptions): Analyzer {
  validate(options)
  const rules = Object.freeze([...options.rules])
  const signatures = Object.freeze([...options.signatures])
  const rulesById = new Map(rules.map((rule) => [rule.id, rule]))

  const analyzer: Analyzer = {
    id: options.id,
    required: options.required,
    rules,
    async analyze({ build }) {
      const tallies = signatures.map((): Tally => ({ files: 0, occurrences: 0, samples: [] }))

      // Artifacts are sorted by path. Each artifact is read at most once, and
      // only when a signature searches its kind.
      for (const artifact of build.artifacts) {
        const searches = (signature: FingerprintSignature) =>
          signature.artifactKinds.includes(artifact.kind)
        if (!signatures.some(searches)) {
          continue
        }
        const text = await build.readText(artifact.path)

        for (const [index, signature] of signatures.entries()) {
          if (!searches(signature)) {
            continue
          }
          const tally = tallies[index] as Tally
          const { count, offsets } = scanLiteral(text, signature.pattern, MAX_FINGERPRINT_SNIPPETS)
          if (count === 0) {
            continue
          }
          tally.files += 1
          tally.occurrences += count
          const samples = offsets.map((offset, rank): Sample => ({
            rank,
            evidence: {
              kind: 'snippet',
              text: snippetAt(text, offset, signature.pattern.length),
              location: { file: artifact.path, ...locate(text, offset) },
            },
          }))
          // Array#sort is stable, so equal ranks stay in path order.
          tally.samples = [...tally.samples, ...samples]
            .sort((a, b) => a.rank - b.rank)
            .slice(0, MAX_FINGERPRINT_SNIPPETS)
        }
      }

      const findings: Finding[] = []
      signatures.forEach((signature, index) => {
        const tally = tallies[index] as Tally
        const rule = rulesById.get(signature.ruleId) as FingerprintRule
        if (tally.occurrences > 0) {
          findings.push(toFinding(signature, rule, tally))
        }
      })
      return { findings }
    },
  }
  return Object.freeze(analyzer)
}
