// Runs the hooks of the Vite plugin the way Vite does, against real output
// directories in a temporary root.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { frameworkShield } from '@framework-shield/vite'
import type { FrameworkShieldViteOptions } from '@framework-shield/vite'
import { afterEach, beforeEach, vi } from 'vitest'

/** A fresh temporary Vite root per test; resolved, as Vite resolves its root. */
export function useTempRoot(): () => string {
  let root = ''
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-vite-')))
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

export interface Build {
  readonly outDir?: string
  readonly write?: boolean
  readonly ssr?: boolean | string
  /** Relative to the root; `false` disables it. Default: `public`. */
  readonly publicDir?: string | false
}

export interface Environment extends Build {
  /** The environment consumer; without it, the context has no environment, like Vite 5. */
  readonly consumer?: string | undefined
  /** `this.meta.watchMode` of the hook context. */
  readonly watchMode?: boolean | undefined
}

export const CLEAN = { 'index.html': '<html><body></body></html>', 'assets/a.js': 'x()' }

/** Creates the plugin and returns its hooks, bound the way Vite calls them. */
export function simulate(root: string, options?: FrameworkShieldViteOptions) {
  const info = vi.fn<(message: string) => void>()
  const error = vi.fn<(message: string) => void>()
  const plugin = frameworkShield(options)
  const { configResolved, closeBundle } = plugin
  if (typeof configResolved !== 'function' || typeof closeBundle !== 'function') {
    throw new Error('expected function hooks')
  }
  const config = (build: Build) => ({
    root,
    publicDir: build.publicDir === false ? '' : join(root, build.publicDir ?? 'public'),
    build: { outDir: build.outDir ?? 'dist', write: build.write ?? true, ssr: build.ssr ?? false },
    logger: { info, error, warn: vi.fn() },
  })
  return {
    info,
    error,
    configResolved: async (build: Build = {}) => {
      await configResolved.call(undefined as never, config(build) as never)
    },
    closeBundle: async (environment: Environment = {}, buildError?: Error) => {
      const { consumer, watchMode = false } = environment
      const context = {
        meta: { watchMode },
        ...(consumer === undefined
          ? {}
          : { environment: { config: { ...config(environment), consumer } } }),
      }
      await closeBundle.call(context as never, buildError as never)
    },
  }
}

/**
 * configResolved with `build`, then closeBundle with `environment` (default:
 * the same build), like one `vite build`.
 */
export async function run(
  root: string,
  options: FrameworkShieldViteOptions | undefined,
  build: Environment & { readonly environment?: Build } = {},
  error?: Error,
) {
  const vite = simulate(root, options)
  await vite.configResolved(build)
  const result = vite.closeBundle(
    build.environment === undefined
      ? build
      : { ...build.environment, consumer: build.consumer, watchMode: build.watchMode },
    error,
  )
  return { info: vite.info, error: vite.error, result }
}
