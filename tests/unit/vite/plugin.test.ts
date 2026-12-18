import { ConfigValidationError } from '@framework-shield/core'
import { frameworkShield } from '@framework-shield/vite'
import { describe, expect, it, vi } from 'vitest'
// Internal: the compatibility checks are pure functions tested with injected versions.
import {
  assertCompatible,
  nodeVersionProblem,
  viteVersionProblem,
} from '../../../packages/vite/src/compatibility.js'

describe('Node.js compatibility', () => {
  it.each(['20.19.0', '20.20.1', '22.12.0', '22.24.0', '24.0.0', '26.1.0', 'v22.24.0'])(
    'accepts %s',
    (version) => {
      expect(nodeVersionProblem(version)).toBeUndefined()
    },
  )

  it.each(['14.18.0', '18.20.4', '20.18.3', '21.7.3', '22.11.0', 'unknown'])(
    'rejects %s and points to the CLI',
    (version) => {
      expect(nodeVersionProblem(version)).toBe(
        'The Framework Shield Vite plugin requires Node.js ^20.19.0 || >=22.12.0, but this is ' +
          `Node.js ${version}. Use the Framework Shield CLI to audit the build output instead.`,
      )
    },
  )
})

describe('Vite compatibility', () => {
  it.each(['5.0.0', '5.4.21', '6.4.6', '7.3.8', '8.0.0', '8.4.4', '8.5.0-beta.1'])(
    'accepts %s',
    (version) => {
      expect(viteVersionProblem(version)).toBeUndefined()
    },
  )

  it.each(['2.9.18', '3.2.11', '4.5.14'])('rejects Vite %s and points to the CLI', (version) => {
    expect(viteVersionProblem(version)).toBe(
      `The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but this is Vite ${version}. ` +
        'Use the Framework Shield CLI to audit the build output instead.',
    )
  })

  it.each([
    ['9.0.0', '9'],
    ['10.2.1', '10'],
  ])('rejects Vite %s as not tested yet', (version, major) => {
    expect(viteVersionProblem(version)).toBe(
      `The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but this is Vite ${version}. ` +
        `Vite ${major} has not been tested with the plugin yet. Use the Framework Shield CLI ` +
        'to audit the build output instead.',
    )
  })

  it('rejects a version it cannot read', () => {
    expect(viteVersionProblem('next')).toContain('the Vite version "next" could not be read')
  })

  it('throws the first problem, Node.js before Vite', () => {
    expect(() => {
      assertCompatible({ node: '18.0.0', vite: '4.0.0' })
    }).toThrow(/Node\.js 18\.0\.0/)
    expect(() => {
      assertCompatible({ node: '22.24.0', vite: '9.0.0' })
    }).toThrow(/Vite 9\.0\.0/)
    expect(() => {
      assertCompatible({ node: '22.24.0', vite: '8.4.4' })
    }).not.toThrow()
  })
})

describe('frameworkShield', () => {
  // Calls the configResolved hook with a resolved config that only has a logger.
  async function configResolved(plugin: ReturnType<typeof frameworkShield>) {
    const warn = vi.fn()
    const hook = plugin.configResolved
    const handler = typeof hook === 'function' ? hook : hook?.handler
    await handler?.call(undefined as never, { logger: { warn } } as never)
    return warn
  }

  it('runs with the installed Node.js and Vite versions', () => {
    expect(() => frameworkShield()).not.toThrow()
  })

  it('is a build-only plugin that runs after the others', () => {
    const plugin = frameworkShield()

    expect(plugin).toMatchObject({ name: 'framework-shield', apply: 'build', enforce: 'post' })
  })

  // STEP 1 only: no hook audits the build output yet.
  it('has no build output hooks yet', () => {
    expect(Object.keys(frameworkShield()).sort()).toEqual([
      'apply',
      'configResolved',
      'enforce',
      'name',
    ])
  })

  it('validates the options when it is created', () => {
    expect(() => frameworkShield({ sourcemap: false } as never)).toThrow(ConfigValidationError)
    expect(() => frameworkShield({ failOn: 'urgent' } as never)).toThrow(/failOn: expected one of/)
  })

  it('warns that optimize performs no built-in optimization', async () => {
    const warn = await configResolved(frameworkShield({ optimize: true }))

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      '[framework-shield] optimize is enabled, but Framework Shield has no built-in optimizer, ' +
        'so it performs no built-in optimization. The build output is not modified by this option.',
    )
  })

  it.each([undefined, { optimize: false }])('does not warn with %j', async (options) => {
    expect(await configResolved(frameworkShield(options))).not.toHaveBeenCalled()
  })
})
