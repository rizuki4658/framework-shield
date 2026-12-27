// Runs examples/cli and every command in the CLI documentation with the built
// bin of @framework-shield/cli. The cross-version matrix is `pnpm test:compat:cli`.

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it } from 'vitest'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const EXAMPLE = join(REPO, 'examples', 'cli')
const CLI_PACKAGE = realpathSync(join(EXAMPLE, 'node_modules', '@framework-shield', 'cli'))
const BIN = join(
  CLI_PACKAGE,
  (
    JSON.parse(readFileSync(join(CLI_PACKAGE, 'package.json'), 'utf8')) as {
      bin: Record<string, string>
    }
  ).bin['framework-shield'] ?? '',
)
/** The files of the example; the tests only change copies. */
const EXAMPLE_FILES = ['package.json', 'dist', 'ci', 'budget']
const DOCUMENTS = ['docs/cli.md', 'packages/cli/README.md', 'README.md']
/** Documents whose `json` and `js` blocks are all files of the example. */
const FILE_DOCUMENTS = ['docs/cli.md', 'packages/cli/README.md']
const TIMEOUT = 30_000

/** Every file of the example with its contents, to check that no test changed one. */
function snapshot(): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (path: string): void => {
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) walk(join(path, name))
    } else {
      files[relative(EXAMPLE, path)] = readFileSync(path, 'utf8')
    }
  }
  for (const entry of EXAMPLE_FILES) walk(join(EXAMPLE, entry))
  return files
}

const before = snapshot()
const projects: string[] = []

afterEach(() => {
  for (const dir of projects.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

afterAll(() => {
  expect(snapshot()).toEqual(before)
  expect(existsSync(join(EXAMPLE, 'reports'))).toBe(false)
})

/** A temporary copy of the example, so the CLI never writes into the repository. */
function project(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fs-example-cli-')))
  projects.push(dir)
  for (const entry of EXAMPLE_FILES) {
    cpSync(join(EXAMPLE, entry), join(dir, entry), { recursive: true })
  }
  return dir
}

function cli(cwd: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: TIMEOUT,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

/** `framework-shield audit dist` or `npx framework-shield audit dist` → `['audit', 'dist']`. */
function commandArgs(command: string): string[] {
  const words = command.trim().split(/\s+/)
  if (words[0] === 'npx') words.shift()
  expect(words[0], command).toBe('framework-shield')
  return words.slice(1)
}

/** The arguments of a script of examples/cli/package.json. */
function script(name: string): string[] {
  const { scripts } = JSON.parse(readFileSync(join(EXAMPLE, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
  return commandArgs(scripts[name] ?? '')
}

interface Report {
  readonly schemaVersion: number
  readonly outcome: { readonly failBuild: boolean }
  readonly audit: {
    readonly findings: readonly {
      readonly finding: { readonly ruleId: string }
      readonly severity: string
    }[]
  }
}

function report(path: string): Report {
  return JSON.parse(readFileSync(path, 'utf8')) as Report
}

describe('examples/cli', () => {
  it('audit:basic passes with the defaults', () => {
    const dir = project()
    const run = cli(dir, script('audit:basic'))

    expect(run.status, run.output).toBe(0)
    expect(run.output).toContain('Audit: passed (fail on: critical)')
    expect(run.output).toContain('Result: pass')
  })

  it('audit:ci passes and writes the report, then fails on a source map and still writes it', () => {
    const dir = project()
    const reportPath = join(dir, 'reports', 'framework-shield.json')
    const passed = cli(dir, script('audit:ci'))

    expect(passed.status, passed.output).toBe(0)
    expect(passed.output).toContain('Audit: passed (fail on: medium)')
    expect(passed.output).toContain('JSON report written to ../reports/framework-shield.json.')
    expect(report(reportPath)).toMatchObject({ schemaVersion: 1, outcome: { failBuild: false } })

    appendFileSync(join(dir, 'dist', 'assets', 'index.js'), '//# sourceMappingURL=index.js.map\n')
    writeFileSync(
      join(dir, 'dist', 'assets', 'index.js.map'),
      '{"version":3,"sources":["main.js"],"names":[],"mappings":"AAAA"}\n',
    )
    rmSync(reportPath)
    const failed = cli(dir, script('audit:ci'))

    expect(failed.status, failed.output).toBe(1)
    expect(failed.output).toContain('Result: fail')
    expect(failed.output).toContain('The audit found 1 finding at or above "medium".')
    const failedReport = report(reportPath)
    expect(failedReport.outcome.failBuild).toBe(true)
    expect(
      failedReport.audit.findings.map(({ finding, severity }) => `${finding.ruleId} ${severity}`),
    ).toEqual(['hardening/source-map-policy medium'])
  })

  it('audit:config reads the .mjs budgets: passes within them, fails over them', () => {
    const dir = project()
    const within = cli(dir, script('audit:config'))

    expect(within.status, within.output).toBe(0)
    expect(within.output).toContain('Audit: passed (fail on: medium)')

    // About 30 kB of base64 that gzip cannot shrink below the 10 kB script budget.
    writeFileSync(
      join(dir, 'dist', 'assets', 'data.js'),
      `console.log(${JSON.stringify(randomBytes(22_000).toString('base64'))})\n`,
    )
    const over = cli(dir, script('audit:config'))

    expect(over.status, over.output).toBe(1)
    expect(over.output).toMatch(/Findings: \d+ \(critical 0, high 0, medium [1-9]/)
    expect(over.output).toContain('Result: fail')
  })
})

interface Snippet {
  readonly document: string
  readonly directive: 'example-file' | 'example-run' | undefined
  readonly argument: string
  readonly language: string
  readonly code: string
}

const BLOCK = /(?:<!-- (example-file|example-run): ([^>]*?) -->\n\n)?```(\w+)\n([\s\S]*?)```/g

/** Every fenced block of the documents, with its marker if it has one. */
function blocks(): Snippet[] {
  return DOCUMENTS.flatMap((document) =>
    [...readFileSync(join(REPO, document), 'utf8').matchAll(BLOCK)].map((match) => ({
      document,
      directive: match[1] as Snippet['directive'],
      argument: match[2] ?? '',
      language: match[3] ?? '',
      code: match[4] ?? '',
    })),
  )
}

/** A block of commands of the CLI: a line starts with `framework-shield` or `npx framework-shield`. */
function isCommandBlock({ language, code }: Snippet): boolean {
  return language === 'bash' && /^(?:npx )?framework-shield /m.test(code)
}

/** `cwd=ci; exit=0` → `{ cwd: 'ci', exit: '0' }`. */
function settings(argument: string): Record<string, string> {
  return Object.fromEntries(
    argument.split(';').map((part) => {
      const [key = '', ...value] = part.trim().split('=')
      return [key, value.join('=')]
    }),
  )
}

describe('commands and configuration files in the documentation', () => {
  it('marks every command block with example-run', () => {
    const commands = blocks().filter(isCommandBlock)

    expect(commands.length).toBeGreaterThan(0)
    for (const block of commands) {
      expect(block.directive, `${block.document}:\n${block.code}`).toBe('example-run')
    }
  })

  it('marks every JSON and JavaScript block of the CLI documents with example-file', () => {
    const files = blocks().filter(
      (b) => FILE_DOCUMENTS.includes(b.document) && ['json', 'js'].includes(b.language),
    )

    expect(files.length).toBeGreaterThan(0)
    for (const block of files) {
      expect(block.directive, `${block.document}:\n${block.code}`).toBe('example-file')
    }
  })

  it.each(
    blocks().filter((b) => FILE_DOCUMENTS.includes(b.document) && b.directive === 'example-file'),
  )('$document quotes examples/cli/$argument exactly', ({ argument, code }) => {
    expect(code).toBe(readFileSync(join(EXAMPLE, argument), 'utf8'))
  })

  it.each(blocks().filter((b) => isCommandBlock(b) && b.directive === 'example-run'))(
    '$document: runs the commands with $argument',
    ({ argument, code }) => {
      const { cwd = '.', exit } = settings(argument)
      const dir = project()
      const commands = code.trim().split('\n')

      expect(commands.length).toBeGreaterThan(0)
      for (const command of commands) {
        const run = cli(join(dir, cwd), commandArgs(command))

        expect(run.status, `${command}\n${run.output}`).toBe(Number(exit))
        expect(run.output).not.toContain(dir)
      }
    },
  )
})
