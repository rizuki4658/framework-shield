// Comparing two reports, such as the build of a main branch (base) and of a
// pull request (head). Pure and deterministic: nothing is read or measured,
// and neither report is changed.

import type { AuditFinding } from '../analysis/audit.js'
import type { MetricsTotal } from '../performance/bundle.js'
import { SEVERITIES } from '../types/classification.js'
import type { Severity } from '../types/classification.js'
import type {
  BudgetScope,
  ExposureLevel,
  ReportBudgetLimit,
  ReportBudgets,
  ReportExposure,
} from './assessment.js'
import type { Report, ReportMetrics, ReportV1 } from './report.js'

/** Either schema version, as `readReport` returns it or `createReport` makes it. */
export type ComparableReport = Report | ReportV1

/** Effective severities of the findings of one identity, by severity. */
export type SeverityCounts = Readonly<Partial<Record<Severity, number>>>

export interface FindingSide {
  readonly count: number
  /** Effective severities: the configured override, or the analyzer's. */
  readonly severities: SeverityCounts
  /** The analyzer's severities, for information. */
  readonly originalSeverities: SeverityCounts
}

/** The findings of one identity: rule id, normalized path, and line. */
export interface FindingGroup {
  readonly ruleId: string
  /** The location path with content hashes replaced by `[hash]`; absent without a location. */
  readonly path?: string
  readonly line?: number
  readonly base?: FindingSide
  readonly head?: FindingSide
}

export type FindingsComparison =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'compared'
      /** Only in head. */
      readonly added: readonly FindingGroup[]
      /** Only in base. */
      readonly removed: readonly FindingGroup[]
      /** In both, with another count or another distribution of effective severities. */
      readonly changed: readonly FindingGroup[]
      readonly unchanged: readonly FindingGroup[]
    }

export interface TotalDelta {
  readonly base: number
  readonly head: number
  /** Head minus base. */
  readonly delta: number
}

export interface CategoryDeltas {
  readonly script: TotalDelta
  readonly style: TotalDelta
  readonly html: TotalDelta
  readonly asset: TotalDelta
  readonly other: TotalDelta
  readonly all: TotalDelta
}

export type NotComparableReason =
  'zlib-version' | 'gzip-level' | 'brotli-version' | 'brotli-quality'

export type SizeComparison =
  | { readonly status: 'compared'; readonly sizes: CategoryDeltas }
  /** Measured on both sides, but with another library version or setting. */
  | { readonly status: 'not-comparable'; readonly reasons: readonly NotComparableReason[] }
  /** Not measured on one side, e.g. Brotli was not asked for. */
  | { readonly status: 'unavailable' }

export type MetricsComparison =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'compared'
      readonly artifacts: CategoryDeltas
      readonly raw: CategoryDeltas
      readonly gzip: SizeComparison
      readonly brotli: SizeComparison
    }

export type ExposureLevelOrUnknown = ExposureLevel | 'not-assessed'

export interface SignalChange {
  readonly ruleId: string
  readonly base?: { readonly level: string; readonly findings: number }
  readonly head?: { readonly level: string; readonly findings: number }
}

export type ExposureComparison =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'compared'
      readonly base: { readonly level: ExposureLevelOrUnknown; readonly partial: boolean }
      readonly head: { readonly level: ExposureLevelOrUnknown; readonly partial: boolean }
      /** `not-comparable` when a side is `not-assessed` or partial. */
      readonly change: 'unchanged' | 'increased' | 'decreased' | 'not-comparable'
      readonly frameworks: {
        readonly added: readonly string[]
        readonly removed: readonly string[]
      }
      /** Signals added, removed, or with another level or number of findings, by rule id. */
      readonly signals: readonly SignalChange[]
    }

export interface BudgetLimitChange {
  readonly scope: BudgetScope
  readonly kind: 'total' | 'each'
  readonly change: 'added' | 'removed' | 'unchanged' | 'changed' | 'not-comparable'
  /** Why the statuses cannot be compared. */
  readonly reasons?: readonly ('compression' | 'limit' | 'not-measured')[]
  readonly base?: ReportBudgetLimit
  readonly head?: ReportBudgetLimit
  /** Head minus base of `measured`, when both sides have it in the same compression. */
  readonly delta?: number
}

export type BudgetsComparison =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'compared'
      readonly compression: { readonly base?: string; readonly head?: string }
      readonly limits: readonly BudgetLimitChange[]
    }

export type ComparisonNote =
  | 'different-schema-versions'
  | 'findings-unavailable'
  | 'metrics-unavailable'
  | 'exposure-unavailable'
  | 'exposure-partial'
  | 'budgets-unavailable'

export interface ReportComparison {
  readonly schemaVersions: { readonly base: 1 | 2; readonly head: 1 | 2 }
  readonly outcome: {
    readonly base: boolean
    readonly head: boolean
    readonly change: 'unchanged' | 'now-failing' | 'now-passing'
  }
  readonly findings: FindingsComparison
  readonly metrics: MetricsComparison
  readonly exposure: ExposureComparison
  readonly budgets: BudgetsComparison
  /** What limits the comparison, sorted. */
  readonly notes: readonly ComparisonNote[]
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

const HASH = /^[A-Za-z0-9_-]{8}$/

/** A content hash of a bundler, not a word: mixed case, a digit, `_`, or `-`. */
function isHash(value: string): boolean {
  return HASH.test(value) && ((/[A-Z]/.test(value) && /[a-z]/.test(value)) || /[0-9_-]/.test(value))
}

/**
 * The path with the content hash of its file name replaced by `[hash]`, so the
 * same file of two builds has the same identity: `assets/index-D1eu51MO.js`
 * becomes `assets/index-[hash].js`, `_nuxt/BZLugN0C.js` becomes
 * `_nuxt/[hash].js`. Only 8 characters right before the extension count, and
 * only when they look like a hash; other names stay as they are.
 */
export function normalizeHashedPath(path: string): string {
  const slash = path.lastIndexOf('/')
  const directory = path.slice(0, slash + 1)
  const name = path.slice(slash + 1)
  const suffix = /^(.+[-.])([A-Za-z0-9_-]{8})((?:\.[A-Za-z0-9]+){1,2})$/.exec(name)
  if (suffix !== null && isHash(suffix[2] as string)) {
    return `${directory}${suffix[1] as string}[hash]${suffix[3] as string}`
  }
  const whole = /^([A-Za-z0-9_-]{8})((?:\.[A-Za-z0-9]+){1,2})$/.exec(name)
  if (whole !== null && /(?:^|\/)_nuxt\/$/.test(directory) && isHash(whole[1] as string)) {
    return `${directory}[hash]${whole[2] as string}`
  }
  return path
}

interface Group {
  readonly ruleId: string
  readonly path?: string
  readonly line?: number
  readonly findings: AuditFinding[]
}

function groups(findings: readonly AuditFinding[]): Map<string, Group> {
  const result = new Map<string, Group>()
  for (const item of findings) {
    const { location } = item.finding
    const path = location === undefined ? undefined : normalizeHashedPath(location.file)
    const line = location?.line
    const key = JSON.stringify([item.finding.ruleId, path ?? null, line ?? null])
    const group = result.get(key) ?? {
      ruleId: item.finding.ruleId,
      ...(path === undefined ? {} : { path }),
      ...(line === undefined ? {} : { line }),
      findings: [],
    }
    group.findings.push(item)
    result.set(key, group)
  }
  return result
}

function counts(severities: readonly Severity[]): SeverityCounts {
  const result: Partial<Record<Severity, number>> = {}
  // Critical first, like the reports.
  for (const severity of [...SEVERITIES].reverse()) {
    const count = severities.filter((item) => item === severity).length
    if (count > 0) {
      result[severity] = count
    }
  }
  return result
}

function side(group: Group): FindingSide {
  return {
    count: group.findings.length,
    severities: counts(group.findings.map((item) => item.severity)),
    originalSeverities: counts(group.findings.map((item) => item.finding.severity)),
  }
}

function compareFindings(base: ComparableReport, head: ComparableReport): FindingsComparison {
  if (base.audit === undefined || head.audit === undefined) {
    return { status: 'unavailable' }
  }
  const before = groups(base.audit.findings)
  const after = groups(head.audit.findings)
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort(compareText)
  const added: FindingGroup[] = []
  const removed: FindingGroup[] = []
  const changed: FindingGroup[] = []
  const unchanged: FindingGroup[] = []
  for (const key of keys) {
    const a = before.get(key)
    const b = after.get(key)
    const any = (a ?? b) as Group
    const identity = {
      ruleId: any.ruleId,
      ...(any.path === undefined ? {} : { path: any.path }),
      ...(any.line === undefined ? {} : { line: any.line }),
    }
    if (a === undefined) {
      added.push({ ...identity, head: side(b as Group) })
    } else if (b === undefined) {
      removed.push({ ...identity, base: side(a) })
    } else {
      const entry = { ...identity, base: side(a), head: side(b) }
      const same =
        entry.base.count === entry.head.count &&
        JSON.stringify(entry.base.severities) === JSON.stringify(entry.head.severities)
      ;(same ? unchanged : changed).push(entry)
    }
  }
  return { status: 'compared', added, removed, changed, unchanged }
}

function deltas(
  base: ReportMetrics,
  head: ReportMetrics,
  pick: (total: MetricsTotal) => number,
): CategoryDeltas {
  const delta = (a: MetricsTotal, b: MetricsTotal): TotalDelta => ({
    base: pick(a),
    head: pick(b),
    delta: pick(b) - pick(a),
  })
  return {
    script: delta(base.categories.script, head.categories.script),
    style: delta(base.categories.style, head.categories.style),
    html: delta(base.categories.html, head.categories.html),
    asset: delta(base.categories.asset, head.categories.asset),
    other: delta(base.categories.other, head.categories.other),
    all: delta(base.all, head.all),
  }
}

function compareMetrics(base: ComparableReport, head: ComparableReport): MetricsComparison {
  const a = 'metrics' in base ? base.metrics : undefined
  const b = 'metrics' in head ? head.metrics : undefined
  if (a === undefined || b === undefined) {
    return { status: 'unavailable' }
  }
  const gzipReasons: NotComparableReason[] = []
  if (a.runtime.zlib !== b.runtime.zlib) gzipReasons.push('zlib-version')
  if (a.runtime.gzipLevel !== b.runtime.gzipLevel) gzipReasons.push('gzip-level')
  let brotli: SizeComparison
  if (a.runtime.brotliQuality === undefined || b.runtime.brotliQuality === undefined) {
    brotli = { status: 'unavailable' }
  } else {
    const reasons: NotComparableReason[] = []
    if (a.runtime.brotli !== b.runtime.brotli) reasons.push('brotli-version')
    if (a.runtime.brotliQuality !== b.runtime.brotliQuality) reasons.push('brotli-quality')
    brotli =
      reasons.length > 0
        ? { status: 'not-comparable', reasons }
        : { status: 'compared', sizes: deltas(a, b, (total) => total.brotli ?? 0) }
  }
  return {
    status: 'compared',
    artifacts: deltas(a, b, (total) => total.artifacts),
    raw: deltas(a, b, (total) => total.raw),
    gzip:
      gzipReasons.length > 0
        ? { status: 'not-comparable', reasons: gzipReasons }
        : { status: 'compared', sizes: deltas(a, b, (total) => total.gzip) },
    brotli,
  }
}

const LEVELS: readonly ExposureLevelOrUnknown[] = ['none', 'low', 'medium', 'high']

function compareExposure(base: ComparableReport, head: ComparableReport): ExposureComparison {
  const a: ReportExposure | undefined = 'exposure' in base ? base.exposure : undefined
  const b: ReportExposure | undefined = 'exposure' in head ? head.exposure : undefined
  if (a === undefined || b === undefined) {
    return { status: 'unavailable' }
  }
  const comparable =
    !a.partial && !b.partial && a.level !== 'not-assessed' && b.level !== 'not-assessed'
  const difference = LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)
  const frameworks = (report: ReportExposure) => report.frameworks.map((item) => item.framework)
  const before = new Map(a.signals.map((signal) => [signal.ruleId, signal]))
  const after = new Map(b.signals.map((signal) => [signal.ruleId, signal]))
  const signals = [...new Set([...before.keys(), ...after.keys()])]
    .sort(compareText)
    .flatMap((ruleId): SignalChange[] => {
      const x = before.get(ruleId)
      const y = after.get(ruleId)
      if (x !== undefined && y !== undefined && x.level === y.level && x.findings === y.findings) {
        return []
      }
      return [
        {
          ruleId,
          ...(x === undefined ? {} : { base: { level: x.level, findings: x.findings } }),
          ...(y === undefined ? {} : { head: { level: y.level, findings: y.findings } }),
        },
      ]
    })
  return {
    status: 'compared',
    base: { level: a.level, partial: a.partial },
    head: { level: b.level, partial: b.partial },
    change: !comparable
      ? 'not-comparable'
      : difference > 0
        ? 'increased'
        : difference < 0
          ? 'decreased'
          : 'unchanged',
    frameworks: {
      added: frameworks(b).filter((name) => !frameworks(a).includes(name)),
      removed: frameworks(a).filter((name) => !frameworks(b).includes(name)),
    },
    signals,
  }
}

function compareBudgets(base: ComparableReport, head: ComparableReport): BudgetsComparison {
  // Version 1 has no budgets, and without an audit there is nothing to say.
  // `budgets` is optional in version 2 too: a report without it cannot tell
  // whether limits were added or removed, so the comparison is unavailable.
  if (
    base.schemaVersion === 1 ||
    head.schemaVersion === 1 ||
    base.audit === undefined ||
    head.audit === undefined
  ) {
    return { status: 'unavailable' }
  }
  const a: ReportBudgets | undefined = base.budgets
  const b: ReportBudgets | undefined = head.budgets
  if (a === undefined || b === undefined) {
    return { status: 'unavailable' }
  }
  const key = (limit: ReportBudgetLimit) => `${limit.scope} ${limit.kind}`
  const before = new Map(a.limits.map((limit) => [key(limit), limit]))
  const after = new Map(b.limits.map((limit) => [key(limit), limit]))
  // In the order of head, then the limits only base has.
  const order = [...after.keys(), ...[...before.keys()].filter((name) => !after.has(name))]
  const limits = order.map((name): BudgetLimitChange => {
    const x = before.get(name)
    const y = after.get(name)
    const { scope, kind } = (x ?? y) as ReportBudgetLimit
    if (x === undefined) {
      return { scope, kind, change: 'added', head: { ...(y as ReportBudgetLimit) } }
    }
    if (y === undefined) {
      return { scope, kind, change: 'removed', base: { ...x } }
    }
    const reasons: ('compression' | 'limit' | 'not-measured')[] = []
    if (a.compression !== b.compression) reasons.push('compression')
    if (x.limit !== y.limit) reasons.push('limit')
    if (x.status === 'not-measured' || y.status === 'not-measured') reasons.push('not-measured')
    const delta =
      a.compression === b.compression && x.measured !== undefined && y.measured !== undefined
        ? { delta: y.measured - x.measured }
        : {}
    if (reasons.length > 0) {
      // Copies: the result is frozen, and the reports must stay as they are.
      return {
        scope,
        kind,
        change: 'not-comparable',
        reasons,
        base: { ...x },
        head: { ...y },
        ...delta,
      }
    }
    return {
      scope,
      kind,
      change: x.status === y.status ? 'unchanged' : 'changed',
      base: { ...x },
      head: { ...y },
      ...delta,
    }
  })
  return {
    status: 'compared',
    compression: { base: a.compression, head: b.compression },
    limits,
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}

/**
 * Compares two reports of either schema version: the outcome, the findings by
 * identity (rule id, location path without content hashes, and line), the
 * metrics (compressed sizes only between equal library versions and
 * settings), the fingerprint exposure, and the budget compliance. What one
 * report does not have is `unavailable`, never a difference.
 */
export function compareReports(base: ComparableReport, head: ComparableReport): ReportComparison {
  const findings = compareFindings(base, head)
  const metrics = compareMetrics(base, head)
  const exposure = compareExposure(base, head)
  const budgets = compareBudgets(base, head)
  const notes: ComparisonNote[] = []
  if (base.schemaVersion !== head.schemaVersion) notes.push('different-schema-versions')
  if (findings.status === 'unavailable') notes.push('findings-unavailable')
  if (metrics.status === 'unavailable') notes.push('metrics-unavailable')
  if (exposure.status === 'unavailable') notes.push('exposure-unavailable')
  if (exposure.status === 'compared' && (exposure.base.partial || exposure.head.partial)) {
    notes.push('exposure-partial')
  }
  if (budgets.status === 'unavailable') notes.push('budgets-unavailable')
  const before = base.outcome.failBuild
  const after = head.outcome.failBuild
  return deepFreeze({
    schemaVersions: { base: base.schemaVersion, head: head.schemaVersion },
    outcome: {
      base: before,
      head: after,
      change: before === after ? 'unchanged' : after ? 'now-failing' : 'now-passing',
    },
    findings,
    metrics,
    exposure,
    budgets,
    notes: notes.sort(compareText),
  })
}
