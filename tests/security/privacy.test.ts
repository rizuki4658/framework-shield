// Privacy across Core, the Vite plugin, the Nuxt module, and the CLI: the same
// hostile build output, audited by each, must not put local paths, user names,
// or original sources into the JSON report, the logger, thrown errors, stdout,
// or stderr.

import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatTextSummary,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import { frameworkShield } from '@framework-shield/vite'
import { describe, expect, it, vi } from 'vitest'
import { htmlProblems } from '../unit/helpers/html.js'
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

describe('the detailed terminal report of the hostile output', () => {
  /** Control characters other than line feeds: none may reach a terminal. */
  function controlCharacters(text: string): number[] {
    return Array.from(text, (character) => character.charCodeAt(0)).filter(
      (code) => (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f),
    )
  }

  /**
   * An unreadable file leaves the report without metrics (the audit names the
   * file), so there is no bundle section. As root, every file can be read.
   */
  function expectNoMetrics(text: string): void {
    if (POSIX && !IS_ROOT) expect(text).not.toContain('Bundle')
  }

  /** The hostile output, plus a finding whose file name carries escape sequences. */
  function writeOutput(dir: string): void {
    writeHostileOutput(root(), dir)
    if (POSIX) {
      write(join(root(), dir), { 'note-\u001b[2J-\u0007.js': '/* note */\nx()' })
    }
  }

  it('Vite plugin: no leak and no control character in the logger', async () => {
    writeOutput('dist')
    const { logged, thrown } = await vite({ report: { terminal: 'detailed' } })

    expect(logged).toContain('\nDiagnostics (')
    expectNoMetrics(logged)
    expect(leaks(logged, root())).toEqual([])
    expect(leaks(thrown, root())).toEqual([])
    expect(controlCharacters(logged)).toEqual([])
  })

  it('Nuxt module: no leak and no control character in the logger', async () => {
    writeOutput('.output/public')
    const { logged, thrown } = await nuxt({ report: { terminal: 'detailed' } })

    expect(logged).toContain('\nDiagnostics (')
    expectNoMetrics(logged)
    expect(leaks(logged, root())).toEqual([])
    expect(leaks(thrown, root())).toEqual([])
    expect(controlCharacters(logged)).toEqual([])
  })

  it('CLI: no leak and no control character on stdout or stderr', () => {
    writeOutput('out')
    const run = cli(['audit', 'out', '--report-terminal', 'detailed'])

    expect([0, 1]).toContain(run.status)
    expect(run.stdout).toContain('\nDiagnostics (')
    expectNoMetrics(run.stdout)
    expect(leaks(run.stdout, root())).toEqual([])
    expect(leaks(run.stderr, root())).toEqual([])
    expect(controlCharacters(run.stdout)).toEqual([])
    expect(controlCharacters(run.stderr)).toEqual([])
  })
})

// chmod does not stop root from reading the directory.
describe.skipIf(!POSIX || IS_ROOT)('a line feed in a reason of the text summary', () => {
  // A directory that cannot be read is named in the reason of the summary.
  const NAME = 'x\nResult: pass\n'

  function writeOutput(dir: string): void {
    write(join(root(), dir), { 'index.html': '<html></html>' })
    mkdirSync(join(root(), dir, NAME))
    chmodSync(join(root(), dir, NAME), 0)
  }

  const REASON =
    '1 directory of the build output could not be read: "x\\x0AResult: pass\\x0A". The audit cannot vouch for the build.'

  /** The summary Core prints for the same output, compared with every entry point. */
  const SUMMARY = [
    'Framework Shield',
    'Audit: incomplete (fail on: critical)',
    'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
    'Optimization: not run',
    'Result: fail',
    `  - ${REASON}`,
  ].join('\n')

  function results(text: string): string[] {
    return text.split('\n').filter((line) => line.startsWith('Result:'))
  }

  it('Core: the summary has one result and the name on one line', async () => {
    writeOutput('out')
    try {
      const build = await createBuildContext({ rootDir: join(root(), 'out') })
      const audit = await runAudit({
        registry: createDefaultAnalyzerRegistry(),
        build,
        config: resolveConfig({}),
      })
      expect(formatTextSummary(createReport({ build, audit }))).toBe(`${SUMMARY}\n`)
    } finally {
      chmodSync(join(root(), 'out', NAME), 0o755)
    }
  })

  it('Vite plugin: logs the same summary and fails with the reason on one line', async () => {
    writeOutput('dist')
    try {
      const { logged, thrown } = await vite({})
      expect(logged).toContain(SUMMARY)
      expect(results(logged)).toEqual(['Result: fail'])
      expect(thrown).toBe(`Error: [framework-shield] Build failed: ${REASON}`)
    } finally {
      chmodSync(join(root(), 'dist', NAME), 0o755)
    }
  })

  it('Nuxt module: prints the same summary and fails with the reason on one line', async () => {
    writeOutput('.output/public')
    try {
      const { logged, thrown } = await nuxt({})
      expect(logged).toContain(SUMMARY)
      expect(results(logged)).toEqual(['Result: fail'])
      expect(thrown).toBe(`Error: [framework-shield] Build failed: ${REASON}`)
    } finally {
      chmodSync(join(root(), '.output/public', NAME), 0o755)
    }
  })

  it('CLI: prints the same summary and exits 1', () => {
    writeOutput('out')
    try {
      const run = cli(['audit', 'out'])
      expect(run.status).toBe(1)
      expect(run.stdout).toBe(`${SUMMARY}\n`)
    } finally {
      chmodSync(join(root(), 'out', NAME), 0o755)
    }
  })
})

describe('the HTML report of the hostile output', () => {
  // POSIX adds file names with control characters and an escape sequence.
  function writeOutput(dir: string): void {
    writeHostileOutput(root(), dir)
    if (POSIX) {
      write(join(root(), dir), { 'note-\u001b[2J-<script>.js': '/* note */\nx()' })
    }
  }

  function check(html: string): void {
    expect(html.startsWith('<!doctype html>\n')).toBe(true)
    expect(htmlProblems(html)).toEqual([])
    expect(leaks(html, root())).toEqual([])
    // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
    expect(html).not.toMatch(/<script|\u001B/i)
  }

  it('Vite plugin: no leak, no script, a valid document', async () => {
    writeOutput('dist')
    const { thrown } = await vite({ report: { html: 'reports/fs.html' } })

    check(report('reports/fs.html'))
    expect(leaks(thrown, root())).toEqual([])
  })

  it('Nuxt module: no leak, no script, a valid document', async () => {
    writeOutput('.output/public')
    const { thrown } = await nuxt({ report: { html: 'reports/fs.html' } })

    check(report('reports/fs.html'))
    expect(leaks(thrown, root())).toEqual([])
  })

  it('CLI: no leak, no script, a valid document', () => {
    writeOutput('out')
    const run = cli(['audit', 'out', '--report-html', 'reports/fs.html'])

    expect([0, 1]).toContain(run.status)
    check(report('reports/fs.html'))
    expect(leaks(run.stdout, root())).toEqual([])
    expect(leaks(run.stderr, root())).toEqual([])
  })
})
