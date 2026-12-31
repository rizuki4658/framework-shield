// Phase 9 STEP 5: reading a JSON report, and the schema validator of Core
// compared with Ajv.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readReport,
  REPORT_SCHEMA,
  REPORT_SCHEMA_V1,
  ReportReadError,
} from '@framework-shield/core'
import { Ajv } from 'ajv'
import { describe, expect, it } from 'vitest'
// Internal: the validator and the size limit are not public exports.
import { REPORT_MAX_BYTES } from '../../../packages/core/src/report/read.js'
import {
  SUPPORTED_KEYWORDS,
  validateSchema,
} from '../../../packages/core/src/report/schema-validator.js'

const GOLDEN = fileURLToPath(new URL('../../golden/reports/', import.meta.url))
const V1 = fileURLToPath(new URL('fixtures/report-v1/', import.meta.url))
const ajv = new Ajv({ strict: true, allErrors: true })
const ajvV2 = ajv.compile(REPORT_SCHEMA)
const ajvV1 = ajv.compile(REPORT_SCHEMA_V1)

type Json = Record<string, unknown>

/**
 * A golden report as an adapter writes it: the golden files leave out the
 * durations, which the schema requires.
 */
function golden(path: string): Json {
  const report = JSON.parse(readFileSync(join(GOLDEN, path), 'utf8')) as {
    timings: { analyzers: Json[]; optimizers: Json[] }
  }
  for (const entry of [...report.timings.analyzers, ...report.timings.optimizers]) {
    entry['durationMs'] ??= 1.5
  }
  return report
}

const GOLDEN_FILES = readdirSync(GOLDEN, { recursive: true, encoding: 'utf8' })
  .map((path) => path.split('\\').join('/'))
  .filter((path) => path.endsWith('.json'))
  .sort()
const V1_FILES = readdirSync(V1)
  .filter((path) => path.endsWith('.json'))
  .sort()

describe('readReport: valid reports', () => {
  it.each(GOLDEN_FILES)('reads golden %s as version 2', (path) => {
    const value = golden(path)
    const read = readReport(JSON.stringify(value))

    expect(read.schemaVersion).toBe(2)
    expect(read.report).toEqual(value)
  })

  it.each(V1_FILES)('reads version 1 fixture %s as version 1', (path) => {
    const read = readReport(readFileSync(join(V1, path), 'utf8'))

    expect(read.schemaVersion).toBe(1)
    expect(read.report.schemaVersion).toBe(1)
  })

  it('freezes the result, deeply', () => {
    const read = readReport(JSON.stringify(golden('nuxt-generate/budgets.json')))
    const frozen = (value: unknown): boolean =>
      typeof value !== 'object' || value === null
        ? true
        : Object.isFrozen(value) && Object.values(value).every(frozen)

    expect(frozen(read)).toBe(true)
    expect(() => {
      ;(read.report as { schemaVersion: number }).schemaVersion = 3
    }).toThrow(TypeError)
  })

  it('accepts a report with a UTF-8 byte order mark only after the caller strips it', () => {
    const text = JSON.stringify(golden('vite-spa/default.json'))

    expect(() => readReport(`\uFEFF${text}`)).toThrow(ReportReadError)
    expect(readReport(text).schemaVersion).toBe(2)
  })
})

describe('readReport: errors', () => {
  const code = (text: string): string => {
    try {
      readReport(text)
    } catch (error) {
      expect(error).toBeInstanceOf(ReportReadError)
      return (error as ReportReadError).code
    }
    throw new Error('readReport did not throw')
  }

  it.each(['', '{', '{"schemaVersion":2', 'NaN', "{'a':1}", '{"a":1,}'])(
    'invalid-json for %j',
    (text) => {
      expect(code(text)).toBe('invalid-json')
    },
  )

  it.each([
    'null',
    '[]',
    '2',
    '"report"',
    '{}',
    '{"schemaVersion":3}',
    '{"schemaVersion":"2"}',
    '{"schemaVersion":2.5}',
  ])('unsupported-version for %s', (text) => {
    expect(code(text)).toBe('unsupported-version')
  })

  it('invalid-report with the JSON Pointers of the first invalid values', () => {
    const value = golden('vite-spa/default.json')
    delete value['build']
    value['extra'] = true
    let error: ReportReadError | undefined
    try {
      readReport(JSON.stringify(value))
    } catch (caught) {
      error = caught as ReportReadError
    }

    expect(error?.code).toBe('invalid-report')
    expect(error?.paths).toEqual(['/build', '/extra'])
    expect(error?.message).toBe(
      'The report does not match the schema of its version: "/build", "/extra".',
    )
  })

  it('names at most 5 paths, escaped and shortened, and never a value of the report', () => {
    const secret = 'sk_live_must_not_appear'
    const value = golden('vite-spa/default.json')
    ;(value['build'] as Json)['artifactCount'] = secret
    for (let index = 0; index < 8; index += 1) {
      value[`extra-${String(index)}`] = secret
    }
    value[`\u001B[31m/${'x'.repeat(300)}`] = secret
    let error: ReportReadError | undefined
    try {
      readReport(JSON.stringify(value))
    } catch (caught) {
      error = caught as ReportReadError
    }

    expect(error?.paths).toHaveLength(5)
    expect(error?.message).not.toContain(secret)
    expect(error?.message).not.toContain('\u001B')
    const long = readReportError({
      ...golden('vite-spa/default.json'),
      [`\u001B[31m/${'x'.repeat(300)}`]: 1,
    })
    expect(long.paths[0]).toMatch(/^\/\\x1B\[31m~1x+…$/)
    expect(long.paths[0]?.length).toBe(120)
  })

  it('too-large above 50 MiB of UTF-8, before parsing, counting multi-byte characters', () => {
    expect(REPORT_MAX_BYTES).toBe(50 * 1024 * 1024)
    expect(code(' '.repeat(REPORT_MAX_BYTES + 1))).toBe('too-large')
    // 2 bytes each in UTF-8: over the limit with half as many characters.
    expect(code('é'.repeat(REPORT_MAX_BYTES / 2 + 1))).toBe('too-large')
    // At the limit, the text is parsed: here it is not JSON.
    expect(code(' '.repeat(REPORT_MAX_BYTES))).toBe('invalid-json')
  })
})

function readReportError(value: unknown): ReportReadError {
  try {
    readReport(JSON.stringify(value))
  } catch (error) {
    return error as ReportReadError
  }
  throw new Error('readReport did not throw')
}

describe('readReport: hostile input', () => {
  it.each([
    '{"schemaVersion":2,"__proto__":{"polluted":true}}',
    '{"schemaVersion":2,"constructor":{"prototype":{"polluted":true}}}',
  ])('rejects %s without polluting a prototype', (text) => {
    expect(() => readReport(text)).toThrow(ReportReadError)
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
    expect(Object.prototype).not.toHaveProperty('polluted')
  })

  it('rejects __proto__ deep inside a valid report', () => {
    const text = JSON.stringify(golden('vite-spa/default.json')).replace(
      '"outcome":{',
      '"outcome":{"__proto__":{"polluted":true},',
    )

    expect(readReportError(JSON.parse(text)).paths).toEqual(['/outcome/__proto__'])
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
  })

  it('rejects deep nesting without exhausting the stack', () => {
    const deep = (depth: number) => `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
    const nested = `{"schemaVersion":2,"outcome":${deep(100_000)}}`

    expect(() => readReport(`${'['.repeat(200_000)}${']'.repeat(200_000)}`)).toThrow(
      ReportReadError,
    )
    expect(() => readReport(nested)).toThrow(ReportReadError)
  })

  it('rejects numbers JSON turns into Infinity', () => {
    const text = JSON.stringify(golden('vite-spa/default.json')).replace(
      /"totalSize":\d+/,
      '"totalSize":1e400',
    )

    expect(() => readReport(text)).toThrow(ReportReadError)
  })
})

/** Every keyword the schemas use, outside of `properties` names, `enum`, `const`, and `required` values. */
function keywords(schema: unknown, inProperties = false, found = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) {
    for (const item of schema) keywords(item, false, found)
  } else if (typeof schema === 'object' && schema !== null) {
    for (const [key, value] of Object.entries(schema)) {
      if (inProperties) {
        keywords(value, false, found)
        continue
      }
      found.add(key)
      if (key === 'properties') keywords(value, true, found)
      else if (key !== 'enum' && key !== 'const' && key !== 'required')
        keywords(value, false, found)
    }
  }
  return found
}

describe('the schema validator of Core', () => {
  it('supports every keyword the schemas use, so a new one fails here first', () => {
    const used = [...keywords(REPORT_SCHEMA), ...keywords(REPORT_SCHEMA_V1)]

    expect(used.filter((keyword) => !SUPPORTED_KEYWORDS.includes(keyword))).toEqual([])
  })

  /** Broken variants of a valid report: one change each. */
  function variants(base: Json): [string, () => unknown][] {
    const copy = (): Json => JSON.parse(JSON.stringify(base)) as Json
    const at = (change: (value: Json) => void) => (): Json => {
      const value = copy()
      change(value)
      return value
    }
    const audit = (value: Json) => value['audit'] as Json
    const firstFinding = (value: Json) =>
      ((audit(value)['findings'] as Json[])[0] as Json)['finding'] as Json
    return [
      ['valid', copy],
      ['a required field missing', at((v) => delete v['outcome'])],
      ['an extra field', at((v) => (v['extra'] = 1))],
      ['an extra nested field', at((v) => ((v['build'] as Json)['extra'] = 1))],
      ['a wrong type', at((v) => ((v['build'] as Json)['artifactCount'] = '3'))],
      ['a fraction for an integer', at((v) => ((v['build'] as Json)['artifactCount'] = 1.5))],
      ['a negative size', at((v) => ((v['build'] as Json)['totalSize'] = -1))],
      ['an enum value', at((v) => (audit(v)['status'] = 'unknown'))],
      ['an absolute path', at((v) => (firstFinding(v)['location'] = { file: '/etc/passwd' }))],
      ['a traversal path', at((v) => (firstFinding(v)['location'] = { file: '../x.js' }))],
      ['line 0', at((v) => (firstFinding(v)['location'] = { file: 'a.js', line: 0 }))],
      [
        'critical with medium confidence',
        at((v) => {
          firstFinding(v)['severity'] = 'critical'
          firstFinding(v)['confidence'] = 'medium'
        }),
      ],
      [
        'a rule id of another pillar',
        at((v) => {
          const finding = firstFinding(v)
          finding['ruleId'] = finding['pillar'] === 'hardening' ? 'fingerprint/x' : 'hardening/x'
        }),
      ],
      ['an empty rule id part', at((v) => (firstFinding(v)['ruleId'] = 'fingerprint/'))],
      [
        'gzip metrics with a Brotli size',
        at((v) => (((v['metrics'] as Json)['all'] as Json)['brotli'] = 1)),
      ],
      [
        'Brotli quality without Brotli sizes',
        at((v) => (((v['metrics'] as Json)['runtime'] as Json)['brotliQuality'] = 11)),
      ],
      [
        'a gzip level above 9',
        at((v) => (((v['metrics'] as Json)['runtime'] as Json)['gzipLevel'] = 10)),
      ],
      ['an unknown exposure level', at((v) => ((v['exposure'] as Json)['level'] = 'extreme'))],
      [
        'zero findings of a signal',
        at((v) => ((((v['exposure'] as Json)['signals'] as Json[])[0] as Json)['findings'] = 0)),
      ],
      [
        'a reason without a message',
        at((v) => ((v['outcome'] as Json)['reasons'] = [{ code: 'audit-failed' }])),
      ],
      [
        'generatedAt without a time zone',
        at((v) => ((v['timings'] as Json)['generatedAt'] = '2026-12-31T10:00:00')),
      ],
      ['null', () => null],
      ['an array', () => []],
    ]
  }

  const CORPUS: [string, Json][] = [
    ...GOLDEN_FILES.map((path): [string, Json] => [path, golden(path)]),
    ...V1_FILES.map((path): [string, Json] => [
      `v1/${path}`,
      JSON.parse(readFileSync(join(V1, path), 'utf8')) as Json,
    ]),
  ]

  it.each(CORPUS)('agrees with Ajv on %s and its broken variants', (_name, report) => {
    const [schema, reference] =
      report['schemaVersion'] === 1 ? [REPORT_SCHEMA_V1, ajvV1] : [REPORT_SCHEMA, ajvV2]
    let compared = 0
    let rejected = 0
    for (const [variant, make] of variants(report)) {
      if (report['schemaVersion'] === 1 && /metrics|exposure/i.test(variant)) continue
      if (
        /finding|critical|rule id|path|line 0/.test(variant) &&
        ((report['audit'] as Json | undefined)?.['findings'] as unknown[] | undefined)?.length === 0
      )
        continue
      let value: unknown
      try {
        value = make()
      } catch {
        // The report lacks the field this variant breaks, e.g. metrics in version 1.
        continue
      }
      const ours = validateSchema(schema, value).length === 0
      compared += 1
      if (!ours) rejected += 1
      expect(ours, `${variant}: Ajv ${JSON.stringify(reference.errors?.slice(0, 2))}`).toBe(
        reference(value),
      )
    }
    // Most variants run, and all but the valid one are rejected.
    expect(compared).toBeGreaterThanOrEqual(report['schemaVersion'] === 1 ? 14 : 20)
    expect(rejected).toBe(compared - 1)
  })

  it('agrees with Ajv on the other schema too: a version 2 report is not version 1', () => {
    const value = golden('vite-spa/default.json')

    expect(validateSchema(REPORT_SCHEMA_V1, value).length === 0).toBe(ajvV1(value))
    expect(ajvV1(value)).toBe(false)
  })
})
