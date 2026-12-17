import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  defineConfig,
  FAIL_ON_VALUES,
  resolveConfig,
  SOURCE_MAP_POLICIES,
  validateConfig,
} from '@framework-shield/core'
import type { ConfigIssue, FrameworkShieldConfig, ResolvedConfig } from '@framework-shield/core'
import { describe, expect, expectTypeOf, it } from 'vitest'

/** Returns the issues of an input that is expected to be invalid. */
function issuesOf(input: unknown): readonly ConfigIssue[] {
  const result = validateConfig(input)
  if (result.ok) {
    throw new Error('expected the configuration to be invalid')
  }
  return result.issues
}

describe('defaults', () => {
  it('documents every default value', () => {
    expect(DEFAULT_CONFIG).toEqual({
      audit: true,
      optimize: false,
      sourceMaps: 'hidden',
      failOn: 'critical',
      rules: {},
      budgets: {},
    })
  })

  it.each([
    ['no input', undefined],
    ['an empty object', {}],
  ])('resolves %s to the defaults', (_case, input) => {
    expect(resolveConfig(input)).toEqual(DEFAULT_CONFIG)
  })

  it('treats undefined values as unset', () => {
    expect(resolveConfig({ audit: undefined, sourceMaps: undefined })).toEqual(DEFAULT_CONFIG)
  })

  it('returns frozen objects', () => {
    const config = resolveConfig({ rules: { 'hardening/exposed-source-map': 'off' } })

    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true)
    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.isFrozen(config.rules)).toBe(true)
  })
})

describe('options', () => {
  it.each([true, false])('accepts audit: %s', (audit) => {
    expect(resolveConfig({ audit }).audit).toBe(audit)
  })

  it.each([true, false])('accepts optimize: %s', (optimize) => {
    expect(resolveConfig({ optimize }).optimize).toBe(optimize)
  })

  it.each(SOURCE_MAP_POLICIES)('accepts sourceMaps: "%s"', (sourceMaps) => {
    expect(resolveConfig({ sourceMaps }).sourceMaps).toBe(sourceMaps)
  })

  it.each(FAIL_ON_VALUES)('accepts failOn: "%s"', (failOn) => {
    expect(resolveConfig({ failOn }).failOn).toBe(failOn)
  })

  it('accepts rule overrides', () => {
    const rules = {
      'hardening/exposed-source-map': 'critical',
      'fingerprint/vue-devtools-hook': 'off',
      'fingerprint/vue-version-string': 'high',
      'performance/bundle-budget': 'informational',
    } as const

    expect(resolveConfig({ rules }).rules).toEqual(rules)
  })

  it('drops rule overrides that are undefined', () => {
    expect(resolveConfig({ rules: { 'quality/stale-artifact': undefined } }).rules).toEqual({})
  })

  it('does not change its input', () => {
    const input = { audit: false, rules: { 'quality/stale-artifact': 'low' } }
    const snapshot = structuredClone(input)

    resolveConfig(input)

    expect(input).toEqual(snapshot)
  })
})

describe('invalid values', () => {
  it.each([
    ['audit', { audit: 'yes' }, 'audit', 'expected true or false, received "yes".'],
    ['optimize', { optimize: 1 }, 'optimize', 'expected true or false, received 1.'],
    [
      'sourceMaps typo',
      { sourceMaps: 'hiden' },
      'sourceMaps',
      'expected one of "hidden", "forbid", "allow", received "hiden". Did you mean "hidden"?',
    ],
    [
      'sourceMaps boolean from the original target API',
      { sourceMaps: false },
      'sourceMaps',
      'expected one of "hidden", "forbid", "allow", received false.',
    ],
    [
      'failOn casing',
      { failOn: 'Critical' },
      'failOn',
      'expected one of "informational", "low", "medium", "high", "critical", "never", received "Critical". Did you mean "critical"?',
    ],
    [
      'failOn unrelated value',
      { failOn: 'always' },
      'failOn',
      'expected one of "informational", "low", "medium", "high", "critical", "never", received "always".',
    ],
    ['rules', { rules: [] }, 'rules', 'expected an object keyed by rule id, received an array.'],
  ])('rejects %s', (_case, input, path, message) => {
    expect(issuesOf(input)).toEqual([{ path, message }])
  })

  it.each([
    ['null', null, 'null'],
    ['an array', [], 'an array'],
    ['a string', 'audit', '"audit"'],
    ['a class instance', new Date(0), 'a value of type object'],
    ['a function', () => undefined, 'a value of type function'],
  ])('rejects %s as the root value', (_case, input, received) => {
    expect(issuesOf(input)).toEqual([
      { path: '(root)', message: `expected an object, received ${received}.` },
    ])
  })

  it('accepts an object without a prototype', () => {
    const input = Object.assign(Object.create(null) as object, { audit: false })

    expect(resolveConfig(input).audit).toBe(false)
  })

  it('reports every problem at once', () => {
    expect(issuesOf({ audit: 'yes', failOn: 'none', extra: true }).map((i) => i.path)).toEqual([
      '(root)',
      'audit',
      'failOn',
    ])
  })

  it('neutralizes control characters in received values', () => {
    const [issue] = issuesOf({ sourceMaps: '\u001b[31mhidden' })

    expect(issue?.message).not.toContain('\u001b')
  })
})

describe('unknown options', () => {
  it.each([
    ['sourcemap', 'sourceMaps'],
    ['failon', 'failOn'],
    ['audits', 'audit'],
    ['rule', 'rules'],
  ])('suggests the intended option for "%s"', (key, suggestion) => {
    expect(issuesOf({ [key]: true })).toEqual([
      {
        path: '(root)',
        message: `unknown option "${key}". Did you mean "${suggestion}"? Valid options: "audit", "optimize", "sourceMaps", "failOn", "rules", "budgets".`,
      },
    ])
  })

  it.each(['production', 'minify'])(
    'rejects "%s" from the original target API without a misleading suggestion',
    (key) => {
      expect(issuesOf({ [key]: true })).toEqual([
        {
          path: '(root)',
          message: `unknown option "${key}". Valid options: "audit", "optimize", "sourceMaps", "failOn", "rules", "budgets".`,
        },
      ])
    },
  )

  it('rejects __proto__ from parsed JSON without polluting prototypes', () => {
    const input: unknown = JSON.parse('{"__proto__": {"polluted": true}}')

    expect(issuesOf(input)[0]?.message).toContain('unknown option "__proto__"')
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('rule overrides', () => {
  it('rejects critical for fingerprint rules', () => {
    expect(issuesOf({ rules: { 'fingerprint/vue-runtime': 'critical' } })).toEqual([
      {
        path: 'rules["fingerprint/vue-runtime"]',
        message: 'fingerprint rules cannot be "critical"; the highest allowed severity is "high".',
      },
    ])
  })

  it('suggests a corrected rule id', () => {
    expect(issuesOf({ rules: { 'hardenning/exposed-source-map': 'off' } })).toEqual([
      {
        path: 'rules["hardenning/exposed-source-map"]',
        message:
          'not a valid rule id; expected "<pillar>/<kebab-case-name>" with pillar one of "performance", "hardening", "fingerprint", "quality". Did you mean "hardening/exposed-source-map"?',
      },
    ])
  })

  it('suggests lowercase rule ids', () => {
    expect(issuesOf({ rules: { 'Hardening/Exposed': 'off' } })[0]?.message).toContain(
      'Did you mean "hardening/exposed"?',
    )
  })

  it('does not suggest anything for unrelated rule ids', () => {
    expect(issuesOf({ rules: { 'not-a-rule': 'off' } })[0]?.message).not.toContain('Did you mean')
  })

  it('suggests the intended setting', () => {
    expect(issuesOf({ rules: { 'quality/stale-artifact': 'of' } })).toEqual([
      {
        path: 'rules["quality/stale-artifact"]',
        message:
          'expected one of "off", "informational", "low", "medium", "high", "critical", received "of". Did you mean "off"?',
      },
    ])
  })
})

describe('resolveConfig errors', () => {
  it('throws a ConfigValidationError listing every issue', () => {
    let error: unknown
    try {
      resolveConfig({ audit: 'yes', sourcemap: false })
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(ConfigValidationError)
    expect(error).toBeInstanceOf(Error)
    const validationError = error as ConfigValidationError
    expect(validationError.name).toBe('ConfigValidationError')
    expect(validationError.issues).toHaveLength(2)
    expect(validationError.message).toBe(
      [
        'Invalid Framework Shield configuration:',
        '  - (root): unknown option "sourcemap". Did you mean "sourceMaps"? Valid options: "audit", "optimize", "sourceMaps", "failOn", "rules", "budgets".',
        '  - audit: expected true or false, received "yes".',
      ].join('\n'),
    )
  })

  it('never throws from validateConfig', () => {
    expect(validateConfig(Symbol('config')).ok).toBe(false)
  })
})

describe('types', () => {
  it('defineConfig returns its input unchanged', () => {
    const config = { audit: false } as const

    expect(defineConfig(config)).toBe(config)
  })

  it('makes every option required after resolution', () => {
    expectTypeOf<ResolvedConfig>().toEqualTypeOf<Required<FrameworkShieldConfig>>()
    expectTypeOf<keyof ResolvedConfig>().toEqualTypeOf<
      'audit' | 'optimize' | 'sourceMaps' | 'failOn' | 'rules' | 'budgets'
    >()
  })

  it('rejects options from the original target API', () => {
    // @ts-expect-error -- `sourcemap` was replaced by the `sourceMaps` audit policy
    defineConfig({ sourcemap: false })
    // @ts-expect-error -- `production` is decided by the adapters, not by Core
    defineConfig({ production: true })

    expect(true).toBe(true)
  })

  it('rejects critical fingerprint overrides', () => {
    // @ts-expect-error -- fingerprint rules cannot be critical
    defineConfig({ rules: { 'fingerprint/vue-runtime': 'critical' } })
    defineConfig({ rules: { 'hardening/exposed-source-map': 'critical' } })

    expect(true).toBe(true)
  })

  it('rejects rule ids with an unknown pillar', () => {
    // @ts-expect-error -- "security" is not a pillar
    defineConfig({ rules: { 'security/exposed-source-map': 'off' } })

    expect(true).toBe(true)
  })
})

describe('budgets', () => {
  it('accepts every category, limit, and compression', () => {
    const budgets = {
      compression: 'brotli',
      script: { total: 200_000, each: 100_000 },
      style: { total: 50_000 },
      html: { each: 20_000 },
      asset: { total: 1_000_000 },
      all: { total: 2_000_000 },
    } as const

    const config = resolveConfig({ budgets })
    expect(config.budgets).toEqual(budgets)
    expect(Object.isFrozen(config.budgets)).toBe(true)
    expect(Object.isFrozen(config.budgets.script)).toBe(true)
  })

  it('defaults to no budgets', () => {
    expect(resolveConfig().budgets).toEqual({})
    expect(resolveConfig({ budgets: { script: undefined } }).budgets).toEqual({})
  })

  it.each([
    ['zero', 0],
    ['a negative number', -1],
    ['a fraction', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['an unsafe integer', Number.MAX_SAFE_INTEGER + 1],
    ['a string', '100'],
    ['null', null],
  ])('rejects %s as a limit', (_case, value) => {
    const result = validateConfig({ budgets: { script: { total: value } } })

    expect(result.ok).toBe(false)
    expect(!result.ok && result.issues[0]?.path).toBe('budgets.script.total')
    expect(!result.ok && result.issues[0]?.message).toMatch(
      /^expected a positive integer number of bytes, received /,
    )
  })

  it.each([
    [{ scripts: { total: 1 } }, 'budgets', 'unknown key "scripts". Did you mean "script"?'],
    [{ script: { totl: 1 } }, 'budgets.script', 'unknown key "totl". Did you mean "total"?'],
    [{ all: { each: 1 } }, 'budgets.all', 'unknown key "each". Valid keys: "total".'],
    [{ compression: 'gzipp' }, 'budgets.compression', 'Did you mean "gzip"?'],
    [{ script: 100 }, 'budgets.script', 'expected an object with "total", "each", received 100.'],
  ])('rejects %j', (budgets, path, message) => {
    const result = validateConfig({ budgets })

    expect(result.ok).toBe(false)
    expect(!result.ok && result.issues).toContainEqual({
      path,
      message: expect.stringContaining(message) as unknown,
    })
  })

  it('rejects budgets that are not an object', () => {
    expect(validateConfig({ budgets: [] })).toMatchObject({
      ok: false,
      issues: [{ path: 'budgets', message: 'expected an object, received an array.' }],
    })
  })
})
