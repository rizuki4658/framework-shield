import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Io } from '../../../packages/cli/src/run.js'
import { EXIT, run, supportsColor, withoutPaths } from '../../../packages/cli/src/run.js'

interface Capture {
  readonly io: Io
  readonly out: () => string
  readonly err: () => string
}

function capture(): Capture {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    io: {
      stdout: {
        write(text: string): boolean {
          stdout.push(text)
          return true
        },
      },
      stderr: {
        write(text: string): boolean {
          stderr.push(text)
          return true
        },
      },
    },
    out: () => stdout.join(''),
    err: () => stderr.join(''),
  }
}

let root: string
let output: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'framework-shield-cli-'))
  output = join(root, 'out')
  mkdirSync(output)
  writeFileSync(join(output, 'app.js'), 'console.log("ok");\n')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('CLI shell (STEP 1)', () => {
  it('prints the main and audit help with exit 0', async () => {
    const main = capture()
    expect(await run(['--help'], main.io)).toBe(EXIT.passed)
    expect(main.out()).toContain('Usage: framework-shield <command> [options]')
    expect(main.out()).toContain('Exit codes:')

    const audit = capture()
    expect(await run(['audit', '--help'], audit.io)).toBe(EXIT.passed)
    expect(audit.out()).toContain('Usage: framework-shield audit <directory> [options]')
    expect(audit.out()).toContain('--report-json <path>')
    expect(audit.out()).toContain('--report-terminal <mode>')
    expect(audit.out()).toContain('--report-html <path>')
  })

  it('prints the installed version with exit 0', async () => {
    const io = capture()
    expect(await run(['--version'], io.io)).toBe(EXIT.passed)
    expect(io.out().trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('reports usage errors with a prefix and a hint, exit 2', async () => {
    const io = capture()
    expect(await run([], io.io)).toBe(EXIT.usage)
    expect(io.err()).toBe(
      'framework-shield: Missing command.\n' +
        'framework-shield: Run "framework-shield --help" for usage.\n',
    )
  })

  it('removes absolute paths from messages', () => {
    expect(withoutPaths('Not found: /Users/me/project/dist')).toBe('Not found: <path>')
  })

  it('keeps the punctuation after a removed path', () => {
    expect(withoutPaths('Not found: /Users/me/project/dist.')).toBe('Not found: <path>.')
    expect(withoutPaths('In /a/b.json, line 1; at file:///a/b.mjs:3.')).toBe(
      'In <path>, line 1; at <path>.',
    )
    expect(withoutPaths('Read C:\\work\\app\\config.json.')).toBe('Read <path>.')
    expect(withoutPaths('"/a/b/c.json" (/a/b)')).toBe('"<path>" (<path>)')
  })
})

describe('CLI audit (STEP 2)', () => {
  it('audits a directory and prints the Core summary, exit 0', async () => {
    const io = capture()
    expect(await run(['audit', output], io.io)).toBe(EXIT.passed)
    expect(io.out()).toContain('Framework Shield\n')
    expect(io.out()).toContain('Audit: passed (fail on: critical)')
    expect(io.out()).toContain('Optimization: not run')
    expect(io.out()).toContain('Result: pass')
    expect(io.err()).toBe('')
  })

  it('writes a deterministic JSON report outside the directory', async () => {
    const report = join(root, 'report.json')
    const io = capture()
    expect(await run(['audit', output, '--report-json', report], io.io)).toBe(EXIT.passed)
    expect(existsSync(report)).toBe(true)
    const parsed = JSON.parse(readFileSync(report, 'utf8')) as {
      schemaVersion: number
      outcome: { failBuild: boolean }
      timings: { generatedAt?: string }
    }
    expect(parsed.schemaVersion).toBe(2)
    expect(parsed.outcome.failBuild).toBe(false)
    expect(parsed.timings.generatedAt).toBeUndefined()
    expect(io.out()).toContain(`JSON report written to ${report}.`)
  })

  it('rejects a report path inside the audited directory, exit 2', async () => {
    const io = capture()
    expect(await run(['audit', output, '--report-json', join(output, 'report.json')], io.io)).toBe(
      EXIT.usage,
    )
    expect(io.err()).toContain('framework-shield: The JSON report path is inside')
  })

  it('rejects a missing directory and a file as a directory, exit 2', async () => {
    const missing = capture()
    expect(await run(['audit', join(root, 'missing')], missing.io)).toBe(EXIT.usage)
    expect(missing.err()).toContain('framework-shield: Build output directory not found: <path>')

    const file = join(root, 'file.txt')
    writeFileSync(file, 'x')
    const notDirectory = capture()
    expect(await run(['audit', file], notDirectory.io)).toBe(EXIT.usage)
    expect(notDirectory.err()).toContain('Build output path is not a directory:')
  })

  it('exits 1 when a finding reaches failOn', async () => {
    writeFileSync(join(output, 'dev.js'), '__VUE_HMR_RUNTIME__; [Vue warn] "x";\n')
    writeFileSync(join(root, 'framework-shield.config.json'), '{ "failOn": "medium" }')
    const io = capture()
    expect(await run(['audit', 'out'], io.io, { cwd: root })).toBe(EXIT.failed)
    expect(io.out()).toContain('Result: fail')
    expect(io.out()).toContain('at or above "medium"')
    expect(io.err()).toBe('')
  })

  it('exits 1 when the JSON report cannot be written', async () => {
    const blocker = join(root, 'blocker')
    writeFileSync(blocker, 'x')
    const io = capture()
    expect(await run(['audit', output, '--report-json', join(blocker, 'report.json')], io.io)).toBe(
      EXIT.failed,
    )
    expect(io.out()).toContain('Result: pass')
    expect(io.err()).toContain('framework-shield: The JSON report could not be written (')
  })
})

describe('supportsColor', () => {
  it.each<[string, { isTTY?: boolean }, Record<string, string | undefined>, boolean]>([
    ['a terminal', { isTTY: true }, {}, true],
    ['a terminal with an empty NO_COLOR', { isTTY: true }, { NO_COLOR: '' }, true],
    ['a terminal with NO_COLOR', { isTTY: true }, { NO_COLOR: '1' }, false],
    ['a terminal with NO_COLOR=0', { isTTY: true }, { NO_COLOR: '0' }, false],
    ['a pipe', {}, {}, false],
    ['a pipe with isTTY false', { isTTY: false }, {}, false],
    ['a pipe with FORCE_COLOR', {}, { FORCE_COLOR: '3' }, false],
    [
      'a terminal with NO_COLOR and FORCE_COLOR',
      { isTTY: true },
      { NO_COLOR: '1', FORCE_COLOR: '1' },
      false,
    ],
  ])('%s: %s', (_case, stream, env, expected) => {
    expect(supportsColor(stream, env)).toBe(expected)
  })
})
