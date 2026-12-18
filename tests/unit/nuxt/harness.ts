// Sets up the Nuxt module and runs Nitro's hooks the way a build does, against
// real output directories in a temporary root, with a real consola logger.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import frameworkShield from '@framework-shield/nuxt'
import type { FrameworkShieldNuxtOptions } from '@framework-shield/nuxt'
import { afterEach, beforeEach, vi } from 'vitest'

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

/** A fresh temporary Nuxt root per test, removed afterwards, also on failure. */
export function useTempRoot(): () => string {
  let root = ''
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-nuxt-')))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })
  return () => root
}

export function write(root: string, dir: string, files: Record<string, string>): void {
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

export interface Run {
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
  /** `nuxt.options.dir.public`: relative on Nuxt 3 (default `public`), absolute on Nuxt 4. */
  readonly dirPublic?: string
  /** Stops after nitro:init, like a build that fails before Nitro reaches compiled. */
  readonly stopBeforeCompiled?: boolean
  /** Runs after nitro:init, before compiled, e.g. to change Nitro's options. */
  readonly beforeCompiled?: (nitro: { options: { output: { dir: string } } }) => void
}

/** Sets the module up like Nuxt does, then runs nitro:init and compiled like a build. */
export async function build(root: string, run: Run = {}) {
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
      rootDir: root,
      srcDir: root,
      dir: { public: run.dirPublic ?? 'public' },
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
      output: {
        dir: join(root, '.output'),
        publicDir: join(root, run.publicDir ?? '.output/public'),
      },
      publicAssets: [{ dir: join(root, '.nuxt/dist/client/_nuxt') }, { dir: join(root, 'public') }],
    },
    logger: nitroLogger,
    hooks: { hook: nitroHooks.hook },
  }
  for (let i = 0; i < (run.installs ?? 1); i += 1) {
    await frameworkShield({}, nuxt as never)
  }
  await nuxtHooks.call('nitro:init', nitro)
  run.beforeCompiled?.(nitro)
  const compiled =
    run.stopBeforeCompiled === true ? Promise.resolve() : nitroHooks.call('compiled', nitro)
  return { logger, printed, nitroLogger, create, nuxtHooks, nitroHooks, compiled }
}

export const CLEAN = {
  'index.html': '<html><body></body></html>',
  '_nuxt/entry.js': 'x()',
  'robots.txt': 'User-agent: *',
}
export const COMMENTED = { ...CLEAN, '_nuxt/entry.js': '/* note */\nx()' }
export const SUMMARY_PASS = [
  'Framework Shield',
  'Audit: passed (fail on: critical)',
  'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
  'Optimization: not run',
  'Result: pass',
].join('\n')
