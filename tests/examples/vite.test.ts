// Builds examples/vite and every configuration in the Vite documentation with
// the real Vite CLI, against the built @framework-shield/vite of the workspace.
// The cross-version matrix is `pnpm test:compat`.

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const EXAMPLE = join(REPO, 'examples', 'vite')
const VITE_BIN = join(EXAMPLE, 'node_modules', 'vite', 'bin', 'vite.js')
const DOCUMENTS = ['README.md', 'docs/vite.md', 'packages/vite/README.md']
const TIMEOUT = 60_000

const projects: string[] = []

afterEach(() => {
  for (const dir of projects.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A temporary copy of the example, so builds never write into the repository. */
function project(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fs-example-')))
  projects.push(dir)
  for (const entry of ['index.html', 'src', 'package.json']) {
    cpSync(join(EXAMPLE, entry), join(dir, entry), { recursive: true })
  }
  for (const config of ['vite.config.mjs', 'vite.config.ci.mjs', 'vite.config.budget.mjs']) {
    cpSync(join(EXAMPLE, config), join(dir, config))
  }
  symlinkSync(join(EXAMPLE, 'node_modules'), join(dir, 'node_modules'), 'dir')
  return dir
}

function vite(dir: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [VITE_BIN, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: TIMEOUT,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

function report(dir: string): { schemaVersion: number; outcome: { failBuild: boolean } } {
  return JSON.parse(readFileSync(join(dir, 'reports', 'framework-shield.json'), 'utf8')) as {
    schemaVersion: number
    outcome: { failBuild: boolean }
  }
}

const MEDIUM_FAILURE =
  '[framework-shield] Build failed: The audit found 1 finding at or above "medium".'

describe('examples/vite', () => {
  it(
    'builds with the basic configuration',
    () => {
      const dir = project()
      const run = vite(dir, ['build'])

      expect(run.status).toBe(0)
      expect(run.output).toContain('Result: pass')
      expect(existsSync(join(dir, 'dist', 'index.html'))).toBe(true)
    },
    TIMEOUT,
  )

  it(
    'gates CI: passes and writes the report, then fails on a source map and still writes it',
    () => {
      const dir = project()
      const passed = vite(dir, ['build', '--config', 'vite.config.ci.mjs'])

      expect(passed.status).toBe(0)
      expect(passed.output).toContain(
        '[framework-shield] Report written to reports/framework-shield.json',
      )
      expect(report(dir)).toMatchObject({ schemaVersion: 1, outcome: { failBuild: false } })

      const failed = vite(dir, ['build', '--config', 'vite.config.ci.mjs', '--sourcemap'])

      expect(failed.status).toBe(1)
      expect(failed.output).toContain('Result: fail')
      expect(failed.output).toContain(MEDIUM_FAILURE)
      expect(report(dir).outcome.failBuild).toBe(true)
    },
    TIMEOUT,
  )

  it(
    'enforces the budget: passes within it, fails over it',
    () => {
      const dir = project()
      const within = vite(dir, ['build', '--config', 'vite.config.budget.mjs'])

      expect(within.status).toBe(0)
      expect(within.output).toContain('Result: pass')

      // About 30 kB of base64 that gzip cannot shrink below the 10 kB script budget.
      writeFileSync(
        join(dir, 'src', 'main.js'),
        `console.log(${JSON.stringify(randomBytes(22_000).toString('base64'))})\n`,
      )
      const over = vite(dir, ['build', '--config', 'vite.config.budget.mjs'])

      expect(over.status).toBe(1)
      expect(over.output).toMatch(/Findings: 2 \(critical 0, high 0, medium 2,/)
      expect(over.output).toContain(
        '[framework-shield] Build failed: The audit found 2 findings at or above "medium".',
      )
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

/** Marked JavaScript blocks: Vite configurations. TypeScript blocks are Nuxt's (nuxt.test.ts). */
function snippets(): Snippet[] {
  return DOCUMENTS.flatMap((document) =>
    [...readFileSync(join(REPO, document), 'utf8').matchAll(SNIPPET)]
      .filter((match) => match[3] === 'js')
      .map((match) => ({
        document,
        directive: match[1] as Snippet['directive'],
        argument: match[2] ?? '',
        language: match[3] ?? '',
        code: match[4] ?? '',
      })),
  )
}

/** `args=build --app; exit=0` → `{ args: 'build --app', exit: '0' }`. */
function settings(argument: string): Record<string, string> {
  return Object.fromEntries(
    argument.split(';').map((part) => {
      const [key = '', ...value] = part.trim().split('=')
      return [key, value.join('=')]
    }),
  )
}

describe('configurations in the documentation', () => {
  it('marks every JavaScript block with how it is tested', () => {
    for (const document of DOCUMENTS) {
      const text = readFileSync(join(REPO, document), 'utf8')
      const blocks = (text.match(/```js\n/g) ?? []).length

      expect(snippets().filter((s) => s.document === document && s.language === 'js')).toHaveLength(
        blocks,
      )
    }
  })

  it.each(snippets().filter((s) => s.directive === 'example-file'))(
    '$document quotes examples/vite/$argument exactly',
    ({ argument, code }) => {
      expect(code).toBe(readFileSync(join(EXAMPLE, argument), 'utf8'))
    },
  )

  it.each(snippets().filter((s) => s.directive === 'example-build'))(
    '$document: builds a configuration with $argument',
    ({ argument, code }) => {
      const { args = 'build', exit } = settings(argument)
      const dir = project()
      writeFileSync(join(dir, 'vite.config.recipe.mjs'), code)
      const run = vite(dir, [...args.split(' '), '--config', 'vite.config.recipe.mjs'])

      expect(run.status, run.output).toBe(Number(exit))
      expect(run.output).toContain('Framework Shield\nAudit: ')
    },
    TIMEOUT,
  )

  it.each(snippets().filter((s) => s.directive === 'example-run'))(
    '$document: runs the commands with $argument',
    ({ argument, code }) => {
      const { exit } = settings(argument)
      const dir = project()
      const commands = code.trim().split('\n')

      expect(commands.length).toBeGreaterThan(0)
      for (const command of commands) {
        const [program, ...args] = command.trim().split(/\s+/)

        expect(program).toBe('vite')
        expect(vite(dir, args).status, command).toBe(Number(exit))
      }
    },
    TIMEOUT,
  )
})
