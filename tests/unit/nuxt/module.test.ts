import { ConfigValidationError } from '@framework-shield/core'
import frameworkShield from '@framework-shield/nuxt'
import type { FrameworkShieldNuxtOptions } from '@framework-shield/nuxt'
import { describe, expect, it, vi } from 'vitest'
// Internal: the compatibility checks are pure functions tested with injected versions.
import {
  assertCompatible,
  nodeVersionProblem,
  nuxtVersionProblem,
} from '../../../packages/nuxt/src/compatibility.js'

const CLI = 'Use the Framework Shield CLI to audit the build output instead.'

describe('Node.js compatibility', () => {
  it.each(['20.19.0', '20.19.1', '22.12.0', '22.24.0', '24.24.0', 'v22.24.0'])(
    'accepts %s',
    (version) => {
      expect(nodeVersionProblem(version)).toBeUndefined()
    },
  )

  it.each(['14.18.0', '18.20.5', '20.18.3', '21.7.3', '22.11.0', 'unknown'])(
    'rejects %s and points to the CLI',
    (version) => {
      expect(nodeVersionProblem(version)).toBe(
        'The Framework Shield Nuxt module requires Node.js ^20.19.0 || >=22.12.0, but this is ' +
          `Node.js ${version}. ${CLI}`,
      )
    },
  )
})

describe('Nuxt compatibility', () => {
  it.each(['3.15.0', '3.15.4', '3.21.11', '4.0.0', '4.6.3', '4.7.1', '4.8.0-rc.1'])(
    'accepts %s',
    (version) => {
      expect(nuxtVersionProblem(version)).toBeUndefined()
    },
  )

  it.each(['2.18.1', '3.0.0', '3.14.1592', '3.14.0'])(
    'rejects Nuxt %s and points to the CLI',
    (version) => {
      expect(nuxtVersionProblem(version)).toBe(
        'The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt ' +
          `${version}. ${CLI}`,
      )
    },
  )

  it.each([
    ['5.0.0-alpha.0', '5'],
    ['6.1.0', '6'],
  ])('rejects Nuxt %s as not tested yet', (version, major) => {
    expect(nuxtVersionProblem(version)).toBe(
      'The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt ' +
        `${version}. Nuxt ${major} has not been tested with the module yet. ${CLI}`,
    )
  })

  it.each([undefined, '', 'next'])('rejects a version it cannot read: %j', (version) => {
    expect(nuxtVersionProblem(version)).toBe(
      'The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but the Nuxt version ' +
        `could not be read. ${CLI}`,
    )
  })

  it('throws the first problem, Node.js before Nuxt', () => {
    expect(() => {
      assertCompatible({ node: '18.0.0', nuxt: '3.0.0' })
    }).toThrow(/Node\.js 18\.0\.0/)
    expect(() => {
      assertCompatible({ node: '22.24.0', nuxt: '5.0.0-alpha.0' })
    }).toThrow(/Nuxt 5\.0\.0-alpha\.0/)
    expect(() => {
      assertCompatible({ node: '22.24.0', nuxt: '4.7.1' })
    }).not.toThrow()
  })
})

/** The parts of the Nuxt instance that the module reads. */
function fakeNuxt(options: { dev?: boolean; frameworkShield?: unknown; version?: string } = {}) {
  return {
    _version: options.version ?? '4.7.1',
    options: { dev: options.dev ?? false, frameworkShield: options.frameworkShield },
    hook: vi.fn(),
    hooks: { hook: vi.fn() },
  }
}

function setup(nuxt: ReturnType<typeof fakeNuxt>, inlineOptions: FrameworkShieldNuxtOptions = {}) {
  return frameworkShield(inlineOptions, nuxt as never)
}

describe('the Nuxt module', () => {
  it('describes itself through getMeta, with the frameworkShield config key', async () => {
    expect(await frameworkShield.getMeta?.()).toEqual({
      name: '@framework-shield/nuxt',
      configKey: 'frameworkShield',
    })
  })

  it('sets up with valid options, and without any', () => {
    expect(() =>
      setup(fakeNuxt({ frameworkShield: { audit: true, sourceMaps: 'forbid', failOn: 'high' } })),
    ).not.toThrow()
    expect(() => setup(fakeNuxt())).not.toThrow()
  })

  it.each([
    [{ sourceMaps: 'none' }, /sourceMaps: expected one of/],
    [{ failOn: 'urgent' }, /failOn: expected one of/],
    [{ report: { json: 'r.json' } }, /unknown option "report"/],
    ['forbid', /expected an object/],
  ])('rejects invalid options %j with Core validation', (options, message) => {
    const run = () => setup(fakeNuxt({ frameworkShield: options }))

    expect(run).toThrow(ConfigValidationError)
    expect(run).toThrow(message)
  })

  it('rejects options passed in modules instead of the config key', () => {
    expect(() => setup(fakeNuxt(), { failOn: 'high' })).toThrow(
      'The Framework Shield Nuxt module reads its options from the frameworkShield key of ' +
        'nuxt.config, not from module options in modules. Move them to frameworkShield.',
    )
  })

  it('checks the Nuxt version of the instance', () => {
    expect(() => setup(fakeNuxt({ version: '3.14.1592' }))).toThrow(/this is Nuxt 3\.14\.1592/)
    expect(() => setup(fakeNuxt({ version: '5.0.0-alpha.0' }))).toThrow(/not been tested/)
  })

  it('validates in nuxt dev too, but registers nothing', async () => {
    const dev = fakeNuxt({ dev: true })

    await setup(dev)

    expect(() => setup(fakeNuxt({ dev: true, frameworkShield: { failOn: 'x' } }))).toThrow(
      ConfigValidationError,
    )
    expect(dev.hook).not.toHaveBeenCalled()
    expect(dev.hooks.hook).not.toHaveBeenCalled()
  })

  // STEP 1 only: no hook audits the build output yet.
  it('registers no hook in a build yet', async () => {
    const build = fakeNuxt()

    await setup(build)

    expect(build.hook).not.toHaveBeenCalled()
    expect(build.hooks.hook).not.toHaveBeenCalled()
  })

  it('does not modify the Nuxt options or the user options', async () => {
    const options = Object.freeze({
      failOn: 'high',
      budgets: Object.freeze({ compression: 'gzip' }),
    })
    const nuxt = fakeNuxt({ frameworkShield: options })
    const before = JSON.stringify(nuxt.options)

    await setup(nuxt)

    expect(JSON.stringify(nuxt.options)).toBe(before)
    expect(nuxt.options.frameworkShield).toBe(options)
  })
})
