// Builds examples/nuxt and every Nuxt configuration in the documentation with
// the real Nuxt CLI, against the built @framework-shield/nuxt of the workspace.
// The cross-version matrix is `pnpm test:compat:nuxt`.
//
// Each build runs in a temporary copy inside examples/nuxt (.fs-test-*), whose
// node_modules Node.js finds in the parent directory. A copy elsewhere with a
// symlinked node_modules does not work: Nuxt writes part of the build into
// node_modules/.cache, which the symlink shares between builds.

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const EXAMPLE = join(REPO, 'examples', 'nuxt')
const NUXI = join(EXAMPLE, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs')
const DOCUMENTS = ['README.md', 'docs/nuxt.md', 'packages/nuxt/README.md']
const TIMEOUT = 240_000
const COPY_PREFIX = '.fs-test-'

const copies: string[] = []

beforeAll(() => {
  // Copies left by an interrupted run.
  for (const name of readdirSync(EXAMPLE)) {
    if (name.startsWith(COPY_PREFIX)) rmSync(join(EXAMPLE, name), { recursive: true, force: true })
  }
})

afterEach(() => {
  for (const dir of copies.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A temporary copy of the example, with `config` as nuxt.config.ts when given. */
function project(config?: string): string {
  const dir = join(EXAMPLE, `${COPY_PREFIX}${randomBytes(4).toString('hex')}`)
  copies.push(dir)
  for (const entry of ['app', 'public', 'nuxt.config.ts']) {
    cpSync(join(EXAMPLE, entry), join(dir, entry), { recursive: true })
  }
  if (config !== undefined) {
    writeFileSync(join(dir, 'nuxt.config.ts'), config)
  }
  return dir
}

/**
 * The environment of a build, without what tells Nuxt it runs in a test:
 * Nuxt then defaults to `logLevel: 'silent'`, as users' builds do not.
 */
function buildEnv(): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(
    ([name]) => name !== 'NODE_ENV' && name !== 'TEST' && !name.startsWith('VITEST'),
  )
  return { ...Object.fromEntries(inherited), FORCE_COLOR: '0', NO_COLOR: '1' }
}

/** Runs the Nuxt CLI on the copy: `nuxi <command> <copy> <args>`. */
function nuxi(dir: string, command: string, args: readonly string[] = []) {
  const result = spawnSync(process.execPath, [NUXI, command, relative(EXAMPLE, dir), ...args], {
    cwd: EXAMPLE,
    encoding: 'utf8',
    timeout: TIMEOUT,
    env: buildEnv(),
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

interface AuditFinding {
  readonly severity: string
  readonly finding: {
    readonly ruleId: string
    readonly evidence?: readonly { kind: string; metric?: string; value?: number }[]
  }
}

interface Report {
  readonly schemaVersion: number
  readonly outcome: { readonly failBuild: boolean; readonly reasons: readonly { code: string }[] }
  readonly build: { readonly artifactCount: number }
  readonly audit: { readonly status: string; readonly findings: readonly AuditFinding[] }
}

function report(dir: string): Report {
  return JSON.parse(readFileSync(join(dir, 'reports', 'framework-shield.json'), 'utf8')) as Report
}

const findings = (r: Report, ruleId: string) =>
  r.audit.findings.filter((f) => f.finding.ruleId === ruleId)

function measurement(r: Report, metric: string): number | undefined {
  for (const { finding } of r.audit.findings) {
    for (const evidence of finding.evidence ?? []) {
      if (evidence.kind === 'measurement' && evidence.metric === metric) return evidence.value
    }
  }
  return undefined
}

/** Files below `dir`, recursively, as paths relative to it. */
function files(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path).map((f) => `${name}/${f}`) : [name]
  })
}

const publicFiles = (dir: string) => files(join(dir, '.output', 'public'))
const SUMMARY = /Framework Shield\n.*Audit: (passed|failed)/

describe('examples/nuxt', () => {
  it(
    'builds with the basic configuration, prerendering /about into the audited output',
    () => {
      const dir = project()
      const run = nuxi(dir, 'build')

      expect(run.status, run.output).toBe(0)
      expect(run.output).toMatch(SUMMARY)
      expect(run.output).toContain('Result: pass')
      expect(publicFiles(dir)).toContain('about/index.html')
    },
    TIMEOUT,
  )

  it(
    'generates the site with the basic configuration and audits it',
    () => {
      const dir = project()
      const run = nuxi(dir, 'generate')

      expect(run.status, run.output).toBe(0)
      expect(run.output).toContain('Result: pass')
      expect(publicFiles(dir)).toEqual(expect.arrayContaining(['index.html', 'about/index.html']))
    },
    TIMEOUT,
  )

  it(
    'gates CI: writes the report, and fails on a source map in the public output',
    () => {
      const passing = project()
      const passed = nuxi(passing, 'build', ['--envName', 'ci'])

      expect(passed.status, passed.output).toBe(0)
      expect(passed.output).toContain('Report written to reports/framework-shield.json')
      expect(report(passing)).toMatchObject({ schemaVersion: 1, outcome: { failBuild: false } })

      const failing = project()
      // A source map shipped from public/, which sourceMaps: 'forbid' rejects.
      writeFileSync(
        join(failing, 'public', 'legacy.js.map'),
        '{"version":3,"sources":[],"mappings":""}',
      )
      const failed = nuxi(failing, 'build', ['--envName', 'ci'])

      expect(failed.status).toBe(1)
      expect(failed.output).toContain('[framework-shield] Build failed: The audit found')
      expect(report(failing).outcome.failBuild).toBe(true)
      expect(findings(report(failing), 'hardening/source-map-policy')).toHaveLength(1)
    },
    TIMEOUT,
  )

  it(
    'enforces the budget: passes within it, fails over it',
    () => {
      const within = nuxi(project(), 'build', ['--envName', 'budget'])

      expect(within.status, within.output).toBe(0)
      expect(within.output).toContain('Audit: passed (fail on: medium)')

      const over = project()
      // About 107 kB of base64 that gzip cannot shrink below the script budget.
      writeFileSync(
        join(over, 'public', 'big.js'),
        `console.log("${randomBytes(80_000).toString('base64')}")\n`,
      )
      const failed = nuxi(over, 'build', ['--envName', 'budget'])

      expect(failed.status).toBe(1)
      expect(failed.output).toContain('Audit: failed (fail on: medium)')
      expect(failed.output).toContain('[framework-shield] Build failed: The audit found')
    },
    TIMEOUT,
  )
})

interface Snippet {
  readonly document: string
  readonly directive: 'example-file' | 'example-build' | 'example-run'
  readonly argument: string
  readonly language: string
  readonly code: string
}

const SNIPPET =
  /<!-- (example-file|example-build|example-run): ([^>]*?) -->\n\n```(\w+)\n([\s\S]*?)```/g

/** Marked TypeScript blocks: Nuxt configurations. JavaScript blocks are Vite's (vite.test.ts). */
function snippets(): Snippet[] {
  return DOCUMENTS.flatMap((document) =>
    [...readFileSync(join(REPO, document), 'utf8').matchAll(SNIPPET)]
      .map((match) => ({
        document,
        directive: match[1] as Snippet['directive'],
        argument: match[2] ?? '',
        language: match[3] ?? '',
        code: match[4] ?? '',
      }))
      .filter(
        (s) => s.language === 'ts' || (s.language === 'bash' && s.code.trim().startsWith('nuxi')),
      ),
  )
}

/** `args=generate; exit=0; check=static` → `{ args: 'generate', exit: '0', check: 'static' }`. */
function settings(argument: string): Record<string, string> {
  return Object.fromEntries(
    argument.split(';').map((part) => {
      const [key = '', ...value] = part.trim().split('=')
      return [key, value.join('=')]
    }),
  )
}

const sum = (dir: string, paths: readonly string[]) =>
  paths.reduce((total, path) => total + statSync(join(dir, '.output', 'public', path)).size, 0)

/**
 * What each documented configuration must show, beyond its exit code: read
 * from the JSON report and the public output, not from the terminal alone.
 */
const CHECKS: Record<string, (dir: string, output: string) => void> = {
  summary: (_dir, output) => {
    expect(output).toMatch(SUMMARY)
  },
  static: (dir, output) => {
    const r = report(dir)
    const html = publicFiles(dir).filter((f) => f.endsWith('.html'))
    expect(output).toContain('Result: pass')
    expect(html).toEqual(expect.arrayContaining(['index.html', 'about/index.html']))
    expect(r.build.artifactCount).toBe(publicFiles(dir).length)
    expect(r.audit.status).toBe('passed')
  },
  hybrid: (dir) => {
    const r = report(dir)
    expect(publicFiles(dir)).toContain('about/index.html')
    expect(r.build.artifactCount).toBe(publicFiles(dir).length)
  },
  'source-maps-hidden': (dir) => {
    const r = report(dir)
    const maps = publicFiles(dir).filter((f) => f.endsWith('.map'))
    expect(maps.length).toBeGreaterThan(0)
    expect(findings(r, 'hardening/source-map-policy')).toEqual([])
    expect(findings(r, 'hardening/source-map-present')).toHaveLength(maps.length)
    expect(r.audit.status).toBe('passed')
  },
  'source-maps-allow': (dir) => {
    const r = report(dir)
    const maps = publicFiles(dir).filter((f) => f.endsWith('.map'))
    expect(maps.length).toBeGreaterThan(0)
    expect(findings(r, 'hardening/source-map-policy')).toEqual([])
    expect(findings(r, 'hardening/source-map-present')).toHaveLength(maps.length)
    expect(r.outcome.failBuild).toBe(false)
  },
  'source-maps-forbid': (dir) => {
    const r = report(dir)
    const maps = publicFiles(dir).filter((f) => f.endsWith('.map'))
    const policy = findings(r, 'hardening/source-map-policy')
    // The build itself completed: the failure is the audit's.
    expect(existsSync(join(dir, '.output', 'nitro.json'))).toBe(true)
    expect(policy).toHaveLength(maps.length)
    expect(policy.every((f) => f.severity === 'medium')).toBe(true)
    expect(r.audit.status).toBe('failed')
    expect(r.outcome).toMatchObject({ failBuild: true, reasons: [{ code: 'audit-failed' }] })
  },
  rules: (dir, output) => {
    const r = report(dir)
    expect(findings(r, 'fingerprint/vue-global-flag')).toEqual([])
    expect(findings(r, 'fingerprint/nuxt-payload-global').map((f) => f.severity)).toEqual(['high'])
    expect(r.outcome).toMatchObject({ failBuild: true, reasons: [{ code: 'audit-failed' }] })
    expect(output).toContain('The audit found 1 finding at or above "high".')
  },
  compressed: (dir) => {
    const r = report(dir)
    const all = publicFiles(dir)
    const compressed = all.filter((f) => f.endsWith('.gz') || f.endsWith('.br'))
    expect(compressed.length).toBeGreaterThan(0)
    expect(r.build.artifactCount).toBe(all.length)
    // The total counts every file of the public output, compressed variants included.
    expect(measurement(r, 'all-total-raw')).toBe(sum(dir, all))
    expect(measurement(r, 'all-total-raw')).toBeGreaterThan(
      sum(
        dir,
        all.filter((f) => !compressed.includes(f)),
      ),
    )
  },
  silent: (dir, output) => {
    expect(output).not.toContain('framework-shield')
    expect(output).not.toContain('Framework Shield')
    expect(report(dir)).toMatchObject({ schemaVersion: 1, audit: { status: 'passed' } })
  },
}

describe('Nuxt configurations in the documentation', () => {
  it('marks every TypeScript block with how it is tested', () => {
    for (const document of DOCUMENTS) {
      const text = readFileSync(join(REPO, document), 'utf8')
      const blocks = (text.match(/```ts\n/g) ?? []).length

      expect(
        snippets().filter((s) => s.document === document && s.language === 'ts'),
        document,
      ).toHaveLength(blocks)
    }
  })

  it.each(snippets().filter((s) => s.directive === 'example-file'))(
    '$document quotes examples/nuxt/$argument exactly',
    ({ argument, code }) => {
      expect(code).toBe(readFileSync(join(EXAMPLE, argument), 'utf8'))
    },
  )

  it.each(snippets().filter((s) => s.directive === 'example-build'))(
    '$document: builds a configuration with $argument',
    ({ argument, code }) => {
      const { args = 'build', exit, check = 'summary' } = settings(argument)
      const verify = CHECKS[check]
      expect(verify, `unknown check "${check}"`).toBeDefined()
      const dir = project(code)
      mkdirSync(join(dir, 'reports'), { recursive: true })
      const run = nuxi(dir, args)

      expect(run.status, run.output).toBe(Number(exit))
      verify?.(dir, run.output)
    },
    TIMEOUT,
  )

  it.each(snippets().filter((s) => s.directive === 'example-run'))(
    '$document: runs the commands with $argument',
    ({ argument, code }) => {
      const { exit } = settings(argument)
      const commands = code.trim().split('\n')

      expect(commands.length).toBeGreaterThan(0)
      for (const command of commands) {
        const [program, subcommand = '', ...args] = command.trim().split(/\s+/)
        const dir = project()

        expect(program).toBe('nuxi')
        expect(nuxi(dir, subcommand, args).status, command).toBe(Number(exit))
      }
    },
    TIMEOUT,
  )
})
