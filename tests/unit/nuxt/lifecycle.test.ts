import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import frameworkShield from '@framework-shield/nuxt'
import type { FrameworkShieldNuxtOptions } from '@framework-shield/nuxt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Internal: tested directly for a case a real report cannot produce.
import { failureMessage } from '../../../packages/nuxt/src/audit.js'

// The consola that Nitro's logger is an instance of, resolved through the Nuxt
// that the module is developed with (consola 3.4.2, as in Nuxt 3.15 to 4.7).
const fromNuxt = createRequire(
  createRequire(new URL('../../../packages/nuxt/package.json', import.meta.url)).resolve(
    'nuxt/package.json',
  ),
)

/** The parts of a consola instance the tests use. */
interface Consola {
  readonly level: number
  create(options: { level: string | number }): Consola
  setReporters(reporters: { log(entry: { type: string; args: unknown[] }): void }[]): void
}

const { createConsola } = (await import(pathToFileURL(fromNuxt.resolve('consola')).href)) as {
  createConsola: (options: { level: number }) => Consola
}

let root = ''

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-nuxt-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, dir, path, '..'), { recursive: true })
    writeFileSync(join(root, dir, path), content)
  }
}

type Handler = (...args: unknown[]) => unknown

/** A hook system like Nuxt's and Nitro's: `hook` registers, `call` runs in order. */
function hooks() {
  const handlers = new Map<string, Handler[]>()
  return {
    hook: vi.fn((name: string, handler: Handler) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler])
    }),
    async call(name: string, ...args: unknown[]) {
      for (const handler of handlers.get(name) ?? []) {
        await handler(...args)
      }
    },
    count: (name: string) => handlers.get(name)?.length ?? 0,
  }
}

interface Run {
  readonly options?: FrameworkShieldNuxtOptions | false
  /** `nuxt.options.logLevel`. Default: `info`. */
  readonly logLevel?: 'silent' | 'info' | 'verbose'
  /** The level of Nitro's logger: Nuxt 4 builds use 1 (warnings), Nuxt 3 builds 3. */
  readonly nitroLevel?: number
  readonly dev?: boolean
  readonly prepare?: boolean
  readonly publicDir?: string
  readonly noPublicDir?: boolean
  /** Sets the module up this many times on the same Nuxt instance. */
  readonly installs?: number
}

/** Sets the module up like Nuxt does, then runs nitro:init and compiled like a build. */
async function build(run: Run = {}) {
  const nuxtHooks = hooks()
  const nitroHooks = hooks()
  // Nitro's logger: a consola instance whose output is recorded, not printed.
  const printed: { type: string; message: string }[] = []
  const nitroLogger = createConsola({ level: run.nitroLevel ?? 1 })
  nitroLogger.setReporters([
    {
      log: (entry) => {
        printed.push({ type: entry.type, message: entry.args.map(String).join(' ') })
      },
    },
  ])
  const create = vi.spyOn(nitroLogger, 'create')
  const messages = (type: string) => printed.filter((p) => p.type === type).map((p) => p.message)
  const logger = {
    info: {
      mock: {
        get calls() {
          return messages('info').map((m) => [m])
        },
      },
    },
    warn: {
      mock: {
        get calls() {
          return messages('warn').map((m) => [m])
        },
      },
    },
  }
  const nuxt = {
    _version: '4.7.1',
    options: {
      logLevel: run.logLevel ?? 'info',
      dev: run.dev ?? false,
      _prepare: run.prepare ?? false,
      frameworkShield: run.options,
    },
    hook: nuxtHooks.hook,
  }
  const nitro = {
    options: {
      rootDir: root,
      noPublicDir: run.noPublicDir,
      output: { publicDir: join(root, run.publicDir ?? '.output/public') },
    },
    logger: nitroLogger,
    hooks: { hook: nitroHooks.hook },
  }
  for (let i = 0; i < (run.installs ?? 1); i += 1) {
    await frameworkShield({}, nuxt as never)
  }
  await nuxtHooks.call('nitro:init', nitro)
  const compiled = nitroHooks.call('compiled', nitro)
  return { logger, printed, nitroLogger, create, nuxtHooks, nitroHooks, compiled }
}

const CLEAN = {
  'index.html': '<html><body></body></html>',
  '_nuxt/entry.js': 'x()',
  'robots.txt': 'User-agent: *',
}
const COMMENTED = { ...CLEAN, '_nuxt/entry.js': '/* note */\nx()' }
const SUMMARY_PASS = [
  'Framework Shield',
  'Audit: passed (fail on: critical)',
  'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
  'Optimization: not run',
  'Result: pass',
].join('\n')

describe('hook registration', () => {
  it('registers nitro:init, and compiled on Nitro, once each', async () => {
    write('.output/public', CLEAN)
    const { nuxtHooks, nitroHooks, compiled } = await build()

    await compiled
    expect(nuxtHooks.hook.mock.calls.map(([name]) => name)).toEqual(['nitro:init'])
    expect(nitroHooks.hook.mock.calls.map(([name]) => name)).toEqual(['compiled'])
  })

  it('runs at most once per Nuxt instance', async () => {
    write('.output/public', CLEAN)
    const { printed, nuxtHooks, nitroHooks, compiled } = await build({ installs: 2 })

    await compiled
    expect(nuxtHooks.count('nitro:init')).toBe(1)
    expect(nitroHooks.count('compiled')).toBe(1)
    expect(printed).toHaveLength(1)
  })

  it.each([
    ['nuxt dev', { dev: true }],
    ['nuxi prepare and typecheck', { prepare: true }],
    ['frameworkShield: false', { options: false as const }],
  ])('registers nothing for %s', async (_case, run) => {
    const { nuxtHooks, nitroHooks, printed } = await build(run)

    expect(nuxtHooks.hook).not.toHaveBeenCalled()
    expect(nitroHooks.hook).not.toHaveBeenCalled()
    expect(printed).toEqual([])
  })

  it('does not validate the options with frameworkShield: false', async () => {
    await expect(build({ options: false })).resolves.toBeDefined()
  })
})

describe('the audit at compiled', () => {
  it('audits the public directory and prints the summary', async () => {
    write('.output/public', CLEAN)
    const { logger, compiled } = await build()

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([[SUMMARY_PASS]])
  })

  it('reads the resolved publicDir, not .output/public', async () => {
    write('.output/public', CLEAN)
    write('dist/static', COMMENTED)
    const { compiled } = await build({
      options: { failOn: 'informational' },
      publicDir: 'dist/static',
    })

    await expect(compiled).rejects.toThrow(/Build failed/)
  })

  it('never reads the server or intermediate output', async () => {
    write('.output/public', CLEAN)
    // Findings that would fail the build if these directories were audited.
    write('.output/server', { 'index.mjs': '/* note */\nx()', 'index.mjs.map': '{}' })
    write('.nuxt/dist/client', { '_nuxt/a.js': '/* note */\nx()' })

    const { compiled } = await build({ options: { failOn: 'informational' } })

    await expect(compiled).resolves.toBeUndefined()
  })

  it('fails the build with the reasons of the report, after the summary', async () => {
    write('.output/public', COMMENTED)
    const { logger, compiled } = await build({ options: { failOn: 'informational' } })

    await expect(compiled).rejects.toThrow(
      '[framework-shield] Build failed: The audit found 1 finding at or above "informational".',
    )
    expect(logger.info.mock.calls[0]?.[0]).toContain('Result: fail')
  })

  it('counts compressed variants as ordinary artifacts', async () => {
    const script = 'x()'.repeat(100)
    write('.output/public', {
      ...CLEAN,
      '_nuxt/entry.js': script,
      '_nuxt/entry.js.gz': script,
      '_nuxt/entry.js.br': script,
    })
    const all = 26 + script.length * 3 + 13
    const passes = await build({
      options: { failOn: 'medium', budgets: { compression: 'none', all: { total: all } } },
    })
    const fails = await build({
      options: { failOn: 'medium', budgets: { compression: 'none', all: { total: all - 1 } } },
    })

    await expect(passes.compiled).resolves.toBeUndefined()
    await expect(fails.compiled).rejects.toThrow(/Build failed/)
  })

  it('fails the build when the public directory is missing, without absolute paths', async () => {
    const { compiled } = await build()
    const error = (await compiled.catch((e: unknown) => e)) as Error

    expect(error.message).toBe(
      '[framework-shield] Build failed: The public output directory ".output/public" could not ' +
        'be read (missing or not a directory).',
    )
    expect(error.message).not.toContain(root)
  })

  it.skipIf(process.getuid?.() === 0)(
    'fails the build when the public directory cannot be read (skipped as root)',
    async () => {
      write('.output/public', CLEAN)
      chmodSync(join(root, '.output/public'), 0o000)
      try {
        const { compiled } = await build()

        await expect(compiled).rejects.toThrow(/could not be read \(EACCES\)|Build failed/)
      } finally {
        chmodSync(join(root, '.output/public'), 0o755)
      }
    },
  )
})

describe('skipped audits', () => {
  it('skips audit: false without reading the public directory', async () => {
    // No public directory: reading it would fail the build.
    const { logger, compiled } = await build({ options: { audit: false } })

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([
      ['[framework-shield] Audit skipped: audit is disabled in the Framework Shield options.'],
    ])
  })

  it('skips noPublicDir: true without reading or failing', async () => {
    const { logger, compiled } = await build({ noPublicDir: true })

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([
      [
        '[framework-shield] Audit skipped: Nitro writes no public directory (nitro.noPublicDir ' +
          'is true), so there is no public output to audit.',
      ],
    ])
  })
})

describe('the optimize warning', () => {
  it('warns at nitro:init in a build', async () => {
    write('.output/public', CLEAN)
    const { logger, compiled } = await build({ options: { optimize: true } })

    await compiled
    expect(logger.warn.mock.calls).toEqual([
      [
        "[framework-shield] optimize is enabled, but Framework Shield has no built-in optimizer, so the Nuxt module performs no optimization and does not modify the build output. Custom optimizers run only through Core's runOptimization, which the module does not call.",
      ],
    ])
  })

  it.each([
    ['without optimize', {}],
    ['in nuxt dev', { dev: true, options: { optimize: true } }],
  ])('does not warn %s', async (_case, run) => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build(run)

    await compiled
    expect(printed.filter((p) => p.type === 'warn')).toEqual([])
  })
})

describe('logging', () => {
  it.each([
    ['Nuxt 3, whose build logger is at info', 3],
    ['Nuxt 4, whose build logger is at warnings only', 1],
  ])('prints the summary as info on %s', async (_case, nitroLevel) => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ nitroLevel })

    await compiled
    expect(printed).toEqual([{ type: 'info', message: SUMMARY_PASS }])
  })

  it("derives a logger at the Nuxt log level, without changing Nitro's", async () => {
    write('.output/public', CLEAN)
    const { nitroLogger, create, compiled } = await build({ nitroLevel: 1 })

    await compiled
    expect(create.mock.calls).toEqual([[{ level: 'info' }]])
    expect(nitroLogger.level).toBe(1)
  })

  it('prints skip messages as info, also on Nuxt 4', async () => {
    const { printed, compiled } = await build({ nitroLevel: 1, options: { audit: false } })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['info'])
  })

  it('prints the optimize warning as a warning', async () => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ nitroLevel: 1, options: { optimize: true } })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['warn', 'info'])
  })

  it('prints nothing with logLevel silent, but still fails the build', async () => {
    write('.output/public', COMMENTED)
    const silent = await build({
      logLevel: 'silent',
      nitroLevel: 0,
      options: { optimize: true, failOn: 'informational' },
    })
    const skipped = await build({ logLevel: 'silent', options: { audit: false } })

    await expect(silent.compiled).rejects.toThrow(/Build failed/)
    await skipped.compiled
    expect(silent.printed).toEqual([])
    expect(skipped.printed).toEqual([])
  })

  it('prints the summary with logLevel verbose', async () => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ logLevel: 'verbose', nitroLevel: 1 })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['info'])
  })
})

describe('failureMessage', () => {
  it('has a fallback when the outcome lists no reason', () => {
    expect(failureMessage({ failBuild: true, reasons: [] })).toBe(
      '[framework-shield] Build failed: the Framework Shield report requires the build to fail.',
    )
  })
})
