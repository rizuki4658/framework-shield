import type { Analyzer, AnalyzerContext } from '../analysis/analyzer.js'
import type { Finding } from '../types/finding.js'
import type { RuleMetadata } from '../types/rule.js'

const METADATA_ANALYZER_ID = 'metadata'

const RULES = {
  licenseComment: {
    id: 'hardening/metadata-license-comment',
    pillar: 'hardening',
    title: 'License comment',
    description:
      'A script or style starts with a license or copyright comment. Keep it: the license of ' +
      'the code may require it.',
    defaultSeverity: 'informational',
  },
  comment: {
    id: 'hardening/metadata-comment',
    pillar: 'hardening',
    title: 'Metadata comment',
    description:
      'An artifact contains comments that are neither license comments nor functional ' +
      'markers. They may be worth reviewing.',
    defaultSeverity: 'informational',
  },
} as const satisfies Record<string, RuleMetadata>

export interface CreateMetadataAnalyzerOptions {
  /**
   * Whether a failure of the analyzer makes the audit incomplete. Default:
   * `false`: every finding is informational.
   */
  readonly required?: boolean
}

interface Comment {
  readonly offset: number
  readonly text: string
}

// Comments that tools and frameworks emit on purpose; never reported. The
// sources are listed in docs/metadata.md.
// - `//# sourceMappingURL` is checked by the source map analyzer.
// - `//# allFunctionsCalledOnLoad` is the V8 compile hint Nuxt adds.
const FUNCTIONAL_SCRIPT_COMMENT =
  /^(?:\/\/[#@]|\/\*[#@])[ \t]*(?:sourceMappingURL=|allFunctionsCalledOnLoad\b)/
/** Comments rendered by Vue server-side rendering, which hydration relies on. */
const VUE_SSR_MARKERS: ReadonlySet<string> = new Set([
  '<!--[-->',
  '<!--]-->',
  '<!---->',
  '<!--teleport start-->',
  '<!--teleport end-->',
  '<!--teleport start anchor-->',
  '<!--teleport anchor-->',
])

const LICENSE = /@license|@preserve|\(c\)|©|copyright/i
const VERSION = /\bv?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g
const RAW_TEXT_ELEMENT = /<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g

/**
 * Comments at the start of a script or style, before any code. Only leading
 * comments are read: finding comments inside code reliably needs a parser,
 * because comment-like text also occurs in strings and regular expressions.
 */
function leadingComments(text: string, script: boolean): Comment[] {
  const comments: Comment[] = []
  let i = text.startsWith('﻿') ? 1 : 0
  if (script && text.startsWith('#!', i)) {
    const end = text.indexOf('\n', i)
    i = end === -1 ? text.length : end
  }
  for (;;) {
    while (i < text.length && /\s/.test(text.charAt(i))) {
      i += 1
    }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) {
        break
      }
      comments.push({ offset: i, text: text.slice(i, end + 2) })
      i = end + 2
    } else if (script && text.startsWith('//', i)) {
      const newline = text.indexOf('\n', i)
      const end = newline === -1 ? text.length : newline
      comments.push({ offset: i, text: text.slice(i, end) })
      i = end
    } else {
      break
    }
  }
  return comments
}

/** HTML comments outside elements whose content is not HTML. */
function htmlComments(text: string): Comment[] {
  // Blank out raw text elements, keeping offsets for locations.
  const masked = text.replace(RAW_TEXT_ELEMENT, (element) => ' '.repeat(element.length))
  return [...masked.matchAll(HTML_COMMENT)].map((match) => ({
    offset: match.index,
    text: match[0],
  }))
}

function position(text: string, offset: number): { line: number; column: number } {
  let line = 1
  let lineStart = 0
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) {
    line += 1
    lineStart = i + 1
  }
  return { line, column: offset - lineStart + 1 }
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

function licenseFinding(path: string, text: string, comments: readonly Comment[]): Finding {
  const versions = comments.reduce((n, c) => n + [...c.text.matchAll(VERSION)].length, 0)
  const first = comments[0] as Comment
  return {
    ruleId: RULES.licenseComment.id,
    pillar: 'hardening',
    severity: RULES.licenseComment.defaultSeverity,
    confidence: 'high',
    message:
      `"${path}" starts with ${plural(comments.length, 'license or copyright comment')}. ` +
      `Keep ${comments.length === 1 ? 'it' : 'them'}: the license of the code may require ` +
      `${comments.length === 1 ? 'it' : 'them'}.` +
      (versions > 0
        ? ` ${comments.length === 1 ? 'It contains' : 'They contain'} ${plural(versions, 'version identifier')}.`
        : ''),
    location: { file: path, ...position(text, first.offset) },
    evidence: [
      { kind: 'measurement', metric: 'license-comments', value: comments.length, unit: 'count' },
      { kind: 'measurement', metric: 'version-identifiers', value: versions, unit: 'count' },
    ],
  }
}

function commentFinding(
  path: string,
  text: string,
  comments: readonly Comment[],
  where: string,
): Finding {
  const first = comments[0] as Comment
  return {
    ruleId: RULES.comment.id,
    pillar: 'hardening',
    severity: RULES.comment.defaultSeverity,
    confidence: 'high',
    message:
      `"${path}" contains ${plural(comments.length, 'comment')} ${where} that ` +
      `${comments.length === 1 ? 'is' : 'are'} neither a license comment nor a functional ` +
      'marker. Review whether production needs them.',
    location: { file: path, ...position(text, first.offset) },
    evidence: [{ kind: 'measurement', metric: 'comments', value: comments.length, unit: 'count' }],
  }
}

async function analyze({ build }: AnalyzerContext) {
  const findings: Finding[] = []
  // Only scripts, styles, and HTML are read; build metadata files such as
  // Nuxt's builds/latest.json are used at runtime and never reported.
  for (const artifact of build.artifacts) {
    if (artifact.kind === 'html') {
      const text = await build.readText(artifact.path)
      const comments = htmlComments(text).filter((c) => !VUE_SSR_MARKERS.has(c.text))
      if (comments.length > 0) {
        findings.push(commentFinding(artifact.path, text, comments, 'in the HTML'))
      }
    } else if (artifact.kind === 'script' || artifact.kind === 'style') {
      const text = await build.readText(artifact.path)
      const comments = leadingComments(text, artifact.kind === 'script').filter(
        (c) => !FUNCTIONAL_SCRIPT_COMMENT.test(c.text),
      )
      const licenses = comments.filter((c) => c.text.startsWith('/*!') || LICENSE.test(c.text))
      const others = comments.filter((c) => !licenses.includes(c))
      if (licenses.length > 0) {
        findings.push(licenseFinding(artifact.path, text, licenses))
      }
      if (others.length > 0) {
        findings.push(commentFinding(artifact.path, text, others, 'at the start of the file'))
      }
    }
  }
  return { findings }
}

/**
 * Creates the audit-only Production Hardening analyzer for metadata comments.
 * It never removes or rewrites anything. It reports license comments (to be
 * kept) and other comments to review, but never the content of a comment.
 */
export function createMetadataAnalyzer(options: CreateMetadataAnalyzerOptions = {}): Analyzer {
  return Object.freeze({
    id: METADATA_ANALYZER_ID,
    required: options.required ?? false,
    rules: Object.freeze(Object.values(RULES)),
    analyze,
  })
}
