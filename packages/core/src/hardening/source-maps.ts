import { posix } from 'node:path'
import type { Analyzer, AnalyzerContext } from '../analysis/analyzer.js'
import type { SourceMapPolicy } from '../config/config.js'
import type { Diagnostic, Finding } from '../types/finding.js'
import { redact } from '../types/redaction.js'
import type { RuleMetadata } from '../types/rule.js'

const SOURCE_MAP_ANALYZER_ID = 'source-maps'

const RULES = {
  policy: {
    id: 'hardening/source-map-policy',
    pillar: 'hardening',
    title: 'Source map policy violation',
    description:
      'The build output violates the configured sourceMaps policy: a source map is left in the ' +
      "output under 'forbid', or publicly referenced through sourceMappingURL under 'hidden'.",
    defaultSeverity: 'medium',
  },
  present: {
    id: 'hardening/source-map-present',
    pillar: 'hardening',
    title: 'Source map present',
    description:
      'A source map is in the build output and allowed by the sourceMaps policy. If it is ' +
      'deployed, it can be downloaded even when no artifact references it.',
    defaultSeverity: 'informational',
  },
  embeddedSource: {
    id: 'hardening/source-map-embedded-source',
    pillar: 'hardening',
    title: 'Source map embeds original source',
    description: 'A source map contains the original source code in sourcesContent.',
    defaultSeverity: 'informational',
  },
  localPath: {
    id: 'hardening/source-map-local-path',
    pillar: 'hardening',
    title: 'Source map contains local build paths',
    description:
      'A source map contains absolute file system paths of the machine that built it, which ' +
      'are not needed at runtime.',
    defaultSeverity: 'medium',
  },
} as const satisfies Record<string, RuleMetadata>

export interface CreateSourceMapAnalyzerOptions {
  /**
   * Whether a failure of the analyzer makes the audit incomplete. Default:
   * `true`: it enforces the sourceMaps policy, so a failed check must not pass
   * silently.
   */
  readonly required?: boolean
}

// A sourceMappingURL comment at the start of a line, as bundlers emit it. A
// string that merely contains the text inside code does not match.
const JS_REFERENCE = /^[ \t]*\/\/[#@][ \t]*sourceMappingURL=([^\s'"`]+)[ \t]*$/gm
const CSS_REFERENCE = /\/\*[#@][ \t]*sourceMappingURL=([^\s*]+)[ \t]*\*\//g

// Absolute file system paths of a build machine. POSIX paths only count under
// well-known root directories, so URL paths such as /assets/a.js or /_nuxt/
// never match. The lookbehind excludes paths inside URLs (https://host/home/x)
// and relative package paths (../node_modules/...).
const POSIX_ROOTS = 'Users|home|root|private|tmp|var|opt|srv|mnt|Volumes|usr|etc|workspace|builds'
const POSIX_PATH = new RegExp(`(?<![\\w:/.~@-])/(?:${POSIX_ROOTS})/[^\\s'"\`()<>]+`, 'g')
const WINDOWS_PATH = /(?<![\w])[A-Za-z]:[\\/](?:[^\\/:*?"<>|\s]+[\\/])+[^\\/:*?"<>|\s'`]*/g
const FILE_URL = /\bfile:\/\/\/[^\s'"`()<>]+/g

/** Counts absolute local paths in a string without returning them. */
function countLocalPaths(text: string): number {
  let count = 0
  for (const pattern of [POSIX_PATH, WINDOWS_PATH, FILE_URL]) {
    count += [...text.matchAll(pattern)].length
  }
  return count
}

interface SourceMapContent {
  readonly sources: readonly unknown[]
  readonly sourcesContent: readonly unknown[]
  readonly sourceRoot: unknown
  readonly file: unknown
}

function parseSourceMap(text: string): SourceMapContent | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const map = value as Record<string, unknown>
  return {
    sources: Array.isArray(map['sources']) ? (map['sources'] as unknown[]) : [],
    sourcesContent: Array.isArray(map['sourcesContent'])
      ? (map['sourcesContent'] as unknown[])
      : [],
    sourceRoot: map['sourceRoot'],
    file: map['file'],
  }
}

function decodeDataUri(uri: string): string | undefined {
  const comma = uri.indexOf(',')
  if (comma === -1) {
    return undefined
  }
  const meta = uri.slice('data:'.length, comma)
  const data = uri.slice(comma + 1)
  try {
    return meta.split(';').includes('base64')
      ? Buffer.from(data, 'base64').toString('utf8')
      : decodeURIComponent(data)
  } catch {
    return undefined
  }
}

/** A source map, in its own file or inline in an artifact. */
interface SourceMap {
  /** The `.map` artifact, or the artifact that contains an inline map. */
  readonly path: string
  readonly inline: boolean
  readonly content: SourceMapContent | undefined
}

interface Reference {
  /** The artifact with the sourceMappingURL comment. */
  readonly from: string
  readonly kind: 'file' | 'inline' | 'external'
  /** The referenced artifact path, for `file` references. */
  readonly target?: string
  /** Whether a `file` reference points to an artifact of the output. */
  readonly exists: boolean
}

function resolveReference(from: string, url: string, paths: ReadonlySet<string>): Reference {
  if (url.startsWith('data:')) {
    return { from, kind: 'inline', exists: true }
  }
  // A Windows path (C:\… or C:/…) or network path (\\server\…) names a file on
  // the machine that built the output: its drive letter is not a URL scheme.
  if (/^[a-z]:[\\/]/i.test(url) || url.startsWith('\\\\')) {
    return { from, kind: 'file', exists: false }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
    return { from, kind: 'external', exists: false }
  }
  const pathname = url.split(/[?#]/, 1)[0] ?? ''
  const target = pathname.startsWith('/')
    ? posix.normalize(pathname.slice(1))
    : posix.normalize(posix.join(posix.dirname(from), pathname))
  return { from, kind: 'file', target, exists: paths.has(target) }
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

async function analyze({ build, config }: AnalyzerContext) {
  const policy: SourceMapPolicy = config.sourceMaps
  const paths = new Set(build.artifacts.map((artifact) => artifact.path))
  const diagnostics: Diagnostic[] = []
  const references: Reference[] = []
  const maps: SourceMap[] = []

  const referencing = build.artifacts.filter(
    (artifact) => artifact.kind === 'script' || artifact.kind === 'style',
  )
  for (const artifact of referencing) {
    const text = await build.readText(artifact.path)
    const pattern = artifact.kind === 'style' ? CSS_REFERENCE : JS_REFERENCE
    for (const [, url] of text.matchAll(pattern)) {
      const reference = resolveReference(artifact.path, url ?? '', paths)
      references.push(reference)
      if (reference.kind === 'inline') {
        const decoded = decodeDataUri(url ?? '')
        const content = decoded === undefined ? undefined : parseSourceMap(decoded)
        if (content === undefined) {
          diagnostics.push(invalidMap(artifact.path, 'its inline source map cannot be decoded'))
        }
        maps.push({ path: artifact.path, inline: true, content })
      }
    }
  }

  for (const artifact of build.artifacts.filter((a) => a.kind === 'sourcemap')) {
    const content = parseSourceMap(await build.readText(artifact.path))
    if (content === undefined) {
      diagnostics.push(invalidMap(artifact.path, 'it is not a valid source map'))
    }
    maps.push({ path: artifact.path, inline: false, content })
  }

  const referenced = new Set(
    references.flatMap((r) => (r.kind === 'file' && r.exists && r.target ? [r.target] : [])),
  )
  const findings: Finding[] = [
    ...policyFindings(policy, maps, references),
    ...presentFindings(policy, maps, referenced),
    ...maps.flatMap((map) => embeddedSourceFindings(map)),
    ...maps.flatMap((map) => localPathFindings(map)),
  ]
  return { findings, diagnostics }
}

function invalidMap(path: string, reason: string): Diagnostic {
  return {
    level: 'warning',
    code: 'invalid-source-map',
    message: redact(`Could not analyze the source map content of "${path}": ${reason}.`),
    file: path,
  }
}

function policyFindings(
  policy: SourceMapPolicy,
  maps: readonly SourceMap[],
  references: readonly Reference[],
): Finding[] {
  const finding = (message: string, path: string, artifact?: string): Finding => ({
    ruleId: RULES.policy.id,
    pillar: 'hardening',
    severity: RULES.policy.defaultSeverity,
    confidence: 'high',
    message,
    location: { file: path },
    evidence: [{ kind: 'artifact', path: artifact ?? path }],
  })

  if (policy === 'forbid') {
    return maps.map((map) =>
      map.inline
        ? finding(
            `"${map.path}" contains an inline source map, which sourceMaps: 'forbid' does not allow.`,
            map.path,
          )
        : finding(
            `Source map "${map.path}" is in the build output, which sourceMaps: 'forbid' does not allow.`,
            map.path,
          ),
    )
  }
  if (policy === 'hidden') {
    return references.map((reference) => {
      if (reference.kind === 'inline') {
        return finding(
          `"${reference.from}" embeds its source map through sourceMappingURL, which sourceMaps: 'hidden' does not allow.`,
          reference.from,
        )
      }
      if (reference.kind === 'file' && !reference.exists) {
        // The path is not quoted: an absolute or `../` path names a location
        // on the machine that built the output, often with a user name.
        return finding(
          `"${reference.from}" references a source map that is not in the build output through sourceMappingURL, which sourceMaps: 'hidden' does not allow. The path is not shown, because it can name the machine that built the output.`,
          reference.from,
        )
      }
      const target =
        reference.kind === 'external' ? 'an external URL' : `"${reference.target ?? ''}"`
      return finding(
        `"${reference.from}" references its source map ${target} through sourceMappingURL, which sourceMaps: 'hidden' does not allow.`,
        reference.from,
        reference.exists ? reference.target : undefined,
      )
    })
  }
  return []
}

function presentFindings(
  policy: SourceMapPolicy,
  maps: readonly SourceMap[],
  referenced: ReadonlySet<string>,
): Finding[] {
  const allowed = maps.filter((map) => {
    if (policy === 'allow') {
      return true
    }
    // Under 'hidden', unreferenced map files are allowed; under 'forbid', none.
    return policy === 'hidden' && !map.inline && !referenced.has(map.path)
  })
  return allowed.map((map) => ({
    ruleId: RULES.present.id,
    pillar: 'hardening',
    severity: RULES.present.defaultSeverity,
    confidence: 'high',
    message: map.inline
      ? `"${map.path}" contains an inline source map (allowed by sourceMaps: '${policy}').`
      : `Source map "${map.path}" is in the build output (allowed by sourceMaps: '${policy}'). If it is deployed, it can be downloaded.`,
    location: { file: map.path },
    evidence: [{ kind: 'artifact', path: map.path }],
  }))
}

function embeddedSourceFindings(map: SourceMap): Finding[] {
  const embedded = (map.content?.sourcesContent ?? []).filter(
    (source) => typeof source === 'string' && source.length > 0,
  ).length
  if (embedded === 0) {
    return []
  }
  return [
    {
      ruleId: RULES.embeddedSource.id,
      pillar: 'hardening',
      severity: RULES.embeddedSource.defaultSeverity,
      confidence: 'high',
      message: `${map.inline ? 'The inline source map of ' : 'Source map '}"${map.path}" embeds the original source of ${plural(embedded, 'file')} in sourcesContent.`,
      location: { file: map.path },
      evidence: [
        { kind: 'measurement', metric: 'embedded-sources', value: embedded, unit: 'count' },
      ],
    },
  ]
}

function localPathFindings(map: SourceMap): Finding[] {
  if (map.content === undefined) {
    return []
  }
  const { sources, sourcesContent, sourceRoot, file } = map.content
  const strings = [...sources, ...sourcesContent, sourceRoot, file].filter(
    (value): value is string => typeof value === 'string',
  )
  const paths = strings.reduce((total, value) => total + countLocalPaths(value), 0)
  if (paths === 0) {
    return []
  }
  // The paths themselves are never reported: they describe the build machine.
  return [
    {
      ruleId: RULES.localPath.id,
      pillar: 'hardening',
      severity: RULES.localPath.defaultSeverity,
      confidence: 'high',
      message: `${map.inline ? 'The inline source map of ' : 'Source map '}"${map.path}" contains ${plural(paths, 'absolute file system path')} of the build machine.`,
      location: { file: map.path },
      evidence: [{ kind: 'measurement', metric: 'local-paths', value: paths, unit: 'count' }],
    },
  ]
}

/**
 * Creates the Production Hardening analyzer for source maps. It enforces the
 * sourceMaps policy and reports source maps, embedded original source, and
 * absolute build paths. It analyzes the build output only: it cannot tell
 * whether an artifact is publicly accessible once deployed.
 */
export function createSourceMapAnalyzer(options: CreateSourceMapAnalyzerOptions = {}): Analyzer {
  return Object.freeze({
    id: SOURCE_MAP_ANALYZER_ID,
    required: options.required ?? true,
    rules: Object.freeze(Object.values(RULES)),
    analyze,
  })
}
