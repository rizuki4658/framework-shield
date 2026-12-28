// Privacy across Core, the Vite plugin, the Nuxt module, and the CLI: the same
// hostile build output, audited by each, must not put local paths, user names,
// or original sources into the JSON report, the logger, thrown errors, stdout,
// or stderr.

import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { frameworkShield } from '@framework-shield/vite'
import { describe, expect, it, vi } from 'vitest'
import { build as nuxtBuild } from '../unit/nuxt/harness.js'
import { IS_ROOT, leaks, POSIX, useHostileRoot, write, writeHostileOutput } from './hostile.js'

const root = useHostileRoot()

const CLI = (() => {
  const pkg = createRequire(import.meta.url).resolve('@framework-shield/cli/package.json')
  const { bin } = JSON.parse(readFileSync(pkg, 'utf8')) as { bin: Record<string, string> }
  return join(dirname(pkg), bin['framework-shield'] ?? '')
})()

/**
 * The message of a thrown error. Stack traces are left out: they name the
 * installed package files, as every Node.js stack trace does.
 */
function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

/** Runs the Vite plugin's hooks like `vite build` on `dist`, recording everything it prints. */
async function vite(options: Parameters<typeof frameworkShield>[0]) {
  const logged: string[] = []
  const log = (message: string) => logged.push(message)
  const plugin = frameworkShield(options)
  const config = {
    root: root(),
    publicDir: join(root(), 'public'),
    build: { outDir: 'dist', write: true, ssr: false },
    logger: { info: vi.fn(log), warn: vi.fn(log), error: vi.fn(log) },
  }
  const { configResolved, closeBundle } = plugin as unknown as {
    configResolved: (config: unknown) => Promise<void>
    closeBundle: (this: unknown) => Promise<void>
  }
  await configResolved(config)
  const thrown = await closeBundle
    .call({
      meta: { watchMode: false },
      environment: { config: { ...config, consumer: 'client' } },
    })
    .then(
      () => '',
      (error: unknown) => errorText(error),
    )
  return { logged: logged.join('\n'), thrown }
}

async function nuxt(options: Record<string, unknown>) {
  const run = await nuxtBuild(root(), { options, logLevel: 'info', nitroLevel: 3 })
  const thrown = await run.compiled.then(
    () => '',
    (error: unknown) => errorText(error),
  )
  return { logged: run.printed.map((p) => p.message).join('\n'), thrown }
}

function cli(args: readonly string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: root(),
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function report(path: string): string {
  return existsSync(join(root(), path)) ? readFileSync(join(root(), path), 'utf8') : ''
}

describe('the same hostile output through every entry point', () => {
  it('Vite plugin: no leak in the report, the logger, or the thrown error', async () => {
    writeHostileOutput(root(), 'dist')
    const { logged, thrown } = await vite({ report: { json: 'reports/fs.json' } })
    const json = report('reports/fs.json')

    expect(json).not.toBe('')
    expect(logged).toContain('Framework Shield')
    expect(leaks(json, root())).toEqual([])
    expect(leaks(logged, root())).toEqual([])
    expect(leaks(thrown, root())).toEqual([])
  })

  it('Nuxt module: no leak in the report, the logger, or the thrown error', async () => {
    writeHostileOutput(root(), '.output/public')
    const { logged, thrown } = await nuxt({ report: { json: 'reports/fs.json' } })
    const json = report('reports/fs.json')

    expect(json).not.toBe('')
    expect(logged).toContain('Framework Shield')
    expect(leaks(json, root())).toEqual([])
    expect(leaks(logged, root())).toEqual([])
    expect(leaks(thrown, root())).toEqual([])
  })

  it('CLI: no leak in the report, stdout, or stderr', () => {
    writeHostileOutput(root(), 'out')
    const run = cli(['audit', 'out', '--report-json', 'reports/fs.json'])
    const json = report('reports/fs.json')

    expect([0, 1]).toContain(run.status)
    expect(json).not.toBe('')
    expect(leaks(json, root())).toEqual([])
    expect(leaks(run.stdout, root())).toEqual([])
    expect(leaks(run.stderr, root())).toEqual([])
  })

  it('CLI: no leak when the directory or a configuration file is invalid', () => {
    write(root(), {
      'bad.json': '{ "failOn": "bogus" }',
      'bad.mjs': 'throw new Error(import.meta.url)\n',
    })
    const runs = [
      cli(['audit', join(root(), 'missing')]),
      cli(['audit', root(), '--config', join(root(), 'bad.json')]),
      cli(['audit', root(), '--config', join(root(), 'bad.mjs')]),
      cli(['audit', root(), '--report-json', join(root(), 'r.json')]),
    ]

    for (const run of runs) {
      expect(run.status).toBe(2)
      expect(leaks(run.stdout + run.stderr, root())).toEqual([])
    }
  })
})

describe.skipIf(!POSIX || IS_ROOT)('an unreadable subdirectory (POSIX, not as root)', () => {
  const lock = (dir: string) => {
    write(root(), { [`${dir}/index.html`]: '<html></html>', [`${dir}/locked/a.js`]: 'x()' })
    chmodSync(join(root(), dir, 'locked'), 0)
  }

  const REASON =
    '1 directory of the build output could not be read: "locked". The audit cannot vouch for the build.'

  // Regression (Phase 8 STEP 3): the CLI used to exit 3 (an internal error),
  // the Nuxt module named the public directory instead of the subdirectory, and
  // the Vite plugin rethrew Core's error with the absolute path.
  it('CLI: exits 1 with the reason in the summary and the report', () => {
    lock('out')
    const run = cli(['audit', 'out', '--report-json', 'reports/fs.json'])
    const json = report('reports/fs.json')

    expect(run.status).toBe(1)
    expect(run.stdout).toContain('Audit: incomplete')
    expect(run.stdout).toContain(REASON)
    expect(run.stderr).toBe('')
    expect(json).toContain('"code": "unreadable-directory"')
    expect(leaks(run.stdout + run.stderr + json, root())).toEqual([])
  })

  it('Nuxt module: fails the build with the reason, after logging the summary', async () => {
    lock('.output/public')
    const { logged, thrown } = await nuxt({})

    expect(logged).toContain('Audit: incomplete')
    expect(logged).toContain(REASON)
    expect(thrown).toContain(`Build failed: ${REASON}`)
    expect(leaks(logged + thrown, root())).toEqual([])
  })

  it('Vite plugin: fails the build with the reason, after logging the summary', async () => {
    lock('dist')
    const { logged, thrown } = await vite({})

    expect(logged).toContain('Audit: incomplete')
    expect(logged).toContain(REASON)
    expect(thrown).toContain(`Build failed: ${REASON}`)
    expect(leaks(logged + thrown, root())).toEqual([])
  })
})
