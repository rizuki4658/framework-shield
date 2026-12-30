import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '@framework-shield/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// Internal: the loader is not a public export of the CLI package.
import { UsageError } from '../../../packages/cli/src/args.js'
import { loadConfig } from '../../../packages/cli/src/config.js'
import type { Io } from '../../../packages/cli/src/run.js'
import { EXIT, run } from '../../../packages/cli/src/run.js'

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
      stdout: { write: (text: string) => stdout.push(text) },
      stderr: { write: (text: string) => stderr.push(text) },
    },
    out: () => stdout.join(''),
    err: () => stderr.join(''),
  }
}

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'framework-shield-cli-config-'))
  mkdirSync(join(root, 'out'))
  writeFileSync(join(root, 'out', 'app.js'), 'console.log("ok");\n')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(name: string, text: string): string {
  const path = join(root, name)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  return path
}

async function loadError(configPath?: string): Promise<string> {
  try {
    await loadConfig({ cwd: root, configPath })
  } catch (error) {
    expect(error).toBeInstanceOf(UsageError)
    return (error as UsageError).message
  }
  throw new Error('loadConfig did not throw')
}

describe('CLI configuration files: discovery', () => {
  it('uses Core defaults without a file', async () => {
    expect(await loadConfig({ cwd: root })).toEqual({
      config: DEFAULT_CONFIG,
      file: undefined,
      reportJson: undefined,
      reportJsonPath: undefined,
      reportBrotli: false,
      reportTerminal: 'summary',
      reportHtml: undefined,
      reportHtmlPath: undefined,
    })
  })

  it('finds framework-shield.config.json in the working directory', async () => {
    write('framework-shield.config.json', '\uFEFF{ "failOn": "high" }')
    const loaded = await loadConfig({ cwd: root })
    expect(loaded.file).toBe('framework-shield.config.json')
    expect(loaded.config.failOn).toBe('high')
  })

  it('finds framework-shield.config.mjs in the working directory', async () => {
    write('framework-shield.config.mjs', 'export default { sourceMaps: "forbid" }\n')
    const loaded = await loadConfig({ cwd: root })
    expect(loaded.file).toBe('framework-shield.config.mjs')
    expect(loaded.config.sourceMaps).toBe('forbid')
  })

  it('does not look in parent folders or the audited directory', async () => {
    write('framework-shield.config.json', '{ "failOn": "high" }')
    write('out/framework-shield.config.json', '{ "failOn": "high" }')
    expect((await loadConfig({ cwd: join(root, 'out', '..', 'out') })).file).toBe(
      'framework-shield.config.json',
    )
    mkdirSync(join(root, 'nested'))
    expect((await loadConfig({ cwd: join(root, 'nested') })).file).toBeUndefined()
  })

  it('rejects both files at once', async () => {
    write('framework-shield.config.json', '{}')
    write('framework-shield.config.mjs', 'export default {}\n')
    expect(await loadError()).toBe(
      'Found both framework-shield.config.json and framework-shield.config.mjs. Keep one, or choose one with --config.',
    )
  })

  it('loads only the --config file, relative to the working directory', async () => {
    write('framework-shield.config.json', '{}')
    write('framework-shield.config.mjs', 'export default {}\n')
    write('ci/shield.json', '{ "failOn": "low" }')
    const loaded = await loadConfig({ cwd: root, configPath: 'ci/shield.json' })
    expect(loaded.file).toBe('ci/shield.json')
    expect(loaded.config.failOn).toBe('low')
  })

  it('rejects a missing, non-file or unsupported --config', async () => {
    expect(await loadError('missing.json')).toBe('Configuration file not found: missing.json.')
    mkdirSync(join(root, 'folder.json'))
    expect(await loadError('folder.json')).toBe('Configuration path is not a file: folder.json.')
    write('shield.js', 'module.exports = {}\n')
    expect(await loadError('shield.js')).toBe(
      'Unsupported configuration file "shield.js": use a .json or .mjs file.',
    )
  })
})

describe('CLI configuration files: contents', () => {
  it('reports invalid JSON with the file name', async () => {
    write('framework-shield.config.json', '{ "failOn": }')
    expect(await loadError()).toMatch(/^framework-shield\.config\.json: Invalid JSON: .+\.$/)
  })

  it('reports a module that throws or has no default export', async () => {
    write('bad.mjs', 'throw new Error("boom")\n')
    expect(await loadError('bad.mjs')).toBe(
      'bad.mjs: The configuration file could not be loaded (Error: boom).',
    )
    write('named.mjs', 'export const config = {}\n')
    expect(await loadError('named.mjs')).toBe(
      'named.mjs: Expected a default export with the configuration object.',
    )
  })

  it('rejects contents that are not a configuration object', async () => {
    write('null.json', 'null')
    expect(await loadError('null.json')).toBe(
      'null.json: Invalid configuration:\n  - (root): expected an object, received null.',
    )
    write('function.mjs', 'export default () => ({})\n')
    expect(await loadError('function.mjs')).toMatch(
      /^function\.mjs: Invalid configuration:\n {2}- \(root\): expected an object/,
    )
  })

  it('lists every Core and report issue', async () => {
    write(
      'framework-shield.config.json',
      JSON.stringify({ failOn: 'bogus', report: { json: 1, pdf: 'x' } }),
    )
    const message = await loadError()
    expect(message).toMatch(
      /^framework-shield\.config\.json: Invalid configuration:\n {2}- failOn: /,
    )
    expect(message).toContain(
      '\n  - report: unknown option "pdf". Valid options: "json", "brotli", "terminal", "html".',
    )
    expect(message).toContain('\n  - report.json: expected a string, received 1.')
  })

  it('resolves report.json against the folder of the file', async () => {
    write('ci/shield.json', '{ "report": { "json": "../reports/shield.json" } }')
    const loaded = await loadConfig({ cwd: root, configPath: 'ci/shield.json' })
    expect(loaded.reportJson).toBe('../reports/shield.json')
    expect(loaded.reportJsonPath).toBe(join(root, 'reports', 'shield.json'))
  })
})

describe('CLI configuration files: run', () => {
  it('writes report.json of the file and prints it as written there', async () => {
    write('ci/shield.json', '{ "report": { "json": "../reports/shield.json" } }')
    const io = capture()
    expect(await run(['audit', 'out', '--config', 'ci/shield.json'], io.io, { cwd: root })).toBe(
      EXIT.passed,
    )
    expect(existsSync(join(root, 'reports', 'shield.json'))).toBe(true)
    expect(io.out()).toContain('JSON report written to ../reports/shield.json.')
  })

  it('lets --report-json win over report.json, relative to the working directory', async () => {
    write('framework-shield.config.json', '{ "report": { "json": "from-file.json" } }')
    const io = capture()
    expect(await run(['audit', 'out', '--report-json', 'flag.json'], io.io, { cwd: root })).toBe(
      EXIT.passed,
    )
    expect(existsSync(join(root, 'flag.json'))).toBe(true)
    expect(existsSync(join(root, 'from-file.json'))).toBe(false)
  })

  it('rejects report.json inside the audited directory, exit 2', async () => {
    write('framework-shield.config.json', '{ "report": { "json": "out/report.json" } }')
    const io = capture()
    expect(await run(['audit', 'out'], io.io, { cwd: root })).toBe(EXIT.usage)
    expect(io.err()).toContain('The JSON report path is inside the audited directory.')
  })

  it('reports configuration errors with exit 2 and no absolute path', async () => {
    const absolute = write('ci/bad.json', '{ "failOn": "bogus" }')
    const io = capture()
    expect(await run(['audit', 'out', '--config', absolute], io.io, { cwd: root })).toBe(EXIT.usage)
    expect(io.err()).toMatch(/^framework-shield: <path>: Invalid configuration:\n {2}- failOn: /)
    expect(io.err()).not.toContain(root)
  })

  it('skips the audit when audit is false, exit 0 and no report', async () => {
    write('framework-shield.config.json', '{ "audit": false, "report": { "json": "r.json" } }')
    const io = capture()
    expect(await run(['audit', 'out'], io.io, { cwd: root })).toBe(EXIT.passed)
    expect(io.out()).toBe(
      'framework-shield: Audit skipped: audit is disabled in framework-shield.config.json. No report was written.\n',
    )
    expect(existsSync(join(root, 'r.json'))).toBe(false)
  })

  it('warns when optimize is enabled without changing the result', async () => {
    write('framework-shield.config.mjs', 'export default { optimize: true }\n')
    const before = readFileSync(join(root, 'out', 'app.js'), 'utf8')
    const io = capture()
    expect(await run(['audit', 'out'], io.io, { cwd: root })).toBe(EXIT.passed)
    expect(io.err()).toBe(
      'framework-shield: optimize is enabled in framework-shield.config.mjs, but the CLI performs no optimization and does not modify the build output.\n',
    )
    expect(io.out()).toContain('Result: pass')
    expect(readFileSync(join(root, 'out', 'app.js'), 'utf8')).toBe(before)
  })
})

describe('CLI configuration files: report.brotli and the report metrics', () => {
  it('reads report.brotli, false by default', async () => {
    write('framework-shield.config.json', '{ "report": { "brotli": true } }')
    expect((await loadConfig({ cwd: root })).reportBrotli).toBe(true)
    write('framework-shield.config.json', '{}')
    expect((await loadConfig({ cwd: root })).reportBrotli).toBe(false)
  })

  it('rejects a report.brotli that is not a boolean', async () => {
    write('framework-shield.config.json', '{ "report": { "brotli": "yes" } }')
    expect(await loadError()).toContain(
      '\n  - report.brotli: expected a boolean, received a value of type string.',
    )
  })

  interface Metrics {
    runtime: { brotliQuality?: number }
    all: { artifacts: number; raw: number; gzip: number; brotli?: number }
  }
  const metricsOf = (path: string) =>
    (JSON.parse(readFileSync(join(root, path), 'utf8')) as { metrics?: Metrics }).metrics

  it.each<[string, string, boolean]>([
    ['without Brotli by default', '{ "report": { "json": "r.json" } }', false],
    ['with Brotli from report.brotli', '{ "report": { "json": "r.json", "brotli": true } }', true],
    [
      'with Brotli from budgets.compression',
      '{ "budgets": { "compression": "brotli" }, "report": { "json": "r.json" } }',
      true,
    ],
  ])('writes the metrics %s', async (_case, config, brotli) => {
    write('framework-shield.config.json', config)
    const io = capture()
    expect(await run(['audit', 'out'], io.io, { cwd: root })).toBe(EXIT.passed)

    const metrics = metricsOf('r.json')
    expect(metrics?.all.artifacts).toBe(1)
    expect(metrics?.all.gzip).toBeGreaterThan(0)
    expect(metrics?.all.brotli === undefined).toBe(!brotli)
    expect(metrics?.runtime.brotliQuality).toBe(brotli ? 11 : undefined)
  })
})

describe('CLI configuration files: report.terminal and --report-terminal', () => {
  // out/app.js has no finding; a leading comment adds an informational one.
  beforeEach(() => {
    writeFileSync(join(root, 'out', 'app.js'), '/* note */\nconsole.log("ok");\n')
  })

  it('reads report.terminal, "summary" by default', async () => {
    write('framework-shield.config.json', '{ "report": { "terminal": "detailed" } }')
    expect((await loadConfig({ cwd: root })).reportTerminal).toBe('detailed')
    write('framework-shield.config.json', '{}')
    expect((await loadConfig({ cwd: root })).reportTerminal).toBe('summary')
  })

  it.each<[string, string]>([
    ['"verbose"', 'expected "summary" or "detailed", received "verbose".'],
    ['false', 'expected "summary" or "detailed", received false.'],
    ['{}', 'expected "summary" or "detailed", received a value of type object.'],
  ])('rejects report.terminal %s', async (value, message) => {
    write('framework-shield.config.json', `{ "report": { "terminal": ${value} } }`)
    expect(await loadError()).toContain(`\n  - report.terminal: ${message}`)
  })

  const SUMMARY_LINES = 5

  it.each<[string, string | undefined, readonly string[], boolean]>([
    ['the text summary by default', undefined, [], false],
    ['the detailed report from report.terminal', '"detailed"', [], true],
    [
      'the detailed report from --report-terminal',
      undefined,
      ['--report-terminal', 'detailed'],
      true,
    ],
    [
      'the text summary when --report-terminal replaces report.terminal',
      '"detailed"',
      ['--report-terminal=summary'],
      false,
    ],
    [
      'the detailed report when --report-terminal replaces report.terminal',
      '"summary"',
      ['--report-terminal', 'detailed'],
      true,
    ],
  ])('prints %s', async (_case, terminal, args, detailed) => {
    if (terminal !== undefined) {
      write('framework-shield.config.json', `{ "report": { "terminal": ${terminal} } }`)
    }
    const io = capture()
    expect(await run(['audit', 'out', ...args], io.io, { cwd: root })).toBe(EXIT.passed)

    const lines = io.out().trimEnd().split('\n')
    if (detailed) {
      expect(lines.slice(SUMMARY_LINES)).toEqual([
        '',
        'Informational (1)',
        '  hardening/metadata-comment  app.js:1:1',
        expect.stringContaining('"app.js" contains 1 comment'),
        '',
        'Exposure: low',
        '  low  hardening/metadata-comment  1 finding',
        '',
        'Bundle without source maps (gzip level 9, Brotli not measured)',
        expect.stringMatching(/^ {2}Category {2}Files {3}Raw +Gzip$/),
        expect.stringMatching(/^ {2}script {8}1 {2}30 B +\d+ B$/),
        '  style         0   0 B   0 B',
        '  html          0   0 B   0 B',
        '  asset         0   0 B   0 B',
        '  other         0   0 B   0 B',
        expect.stringMatching(/^ {2}all {11}1 {2}30 B +\d+ B$/),
      ])
    } else {
      expect(lines).toHaveLength(SUMMARY_LINES)
    }
    expect(io.out()).not.toContain('\u001B')
    expect(io.err()).toBe('')
  })

  it('colors the detailed report only when run() is told to', async () => {
    const plain = capture()
    const colored = capture()
    await run(['audit', 'out', '--report-terminal', 'detailed'], plain.io, { cwd: root })
    await run(['audit', 'out', '--report-terminal', 'detailed'], colored.io, {
      cwd: root,
      color: true,
    })

    expect(colored.out()).toContain('\u001B[2mInformational (1)\u001B[0m')
    expect(colored.out()).toContain('Result: \u001B[32mpass\u001B[0m')
    // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
    expect(colored.out().replace(/\u001B\[[0-9;]*m/g, '')).toBe(plain.out())
  })

  it('never colors the text summary', async () => {
    const io = capture()
    await run(['audit', 'out'], io.io, { cwd: root, color: true })

    expect(io.out()).not.toContain('\u001B')
  })
})

describe('CLI configuration files: report.html and --report-html', () => {
  it('reads report.html relative to the folder of the file', async () => {
    write('ci/framework-shield.config.json', '{ "report": { "html": "../reports/r.html" } }')
    const loaded = await loadConfig({ cwd: root, configPath: 'ci/framework-shield.config.json' })

    expect(loaded.reportHtml).toBe('../reports/r.html')
    expect(loaded.reportHtmlPath).toBe(join(root, 'reports', 'r.html'))
  })

  it.each<[string, string]>([
    ['1', 'expected a string, received 1.'],
    ['" "', 'expected a non-empty path.'],
  ])('rejects report.html %s', async (value, message) => {
    write('framework-shield.config.json', `{ "report": { "html": ${value} } }`)
    expect(await loadError()).toContain(`\n  - report.html: ${message}`)
  })

  it('writes the HTML report after the JSON report, exit 0', async () => {
    const io = capture()
    expect(
      await run(['audit', 'out', '--report-json', 'r/a.json', '--report-html', 'r/a.html'], io.io, {
        cwd: root,
      }),
    ).toBe(EXIT.passed)

    expect(io.out().split('\n').slice(-3)).toEqual([
      'JSON report written to r/a.json.',
      'HTML report written to r/a.html.',
      '',
    ])
    const html = readFileSync(join(root, 'r', 'a.html'), 'utf8')
    expect(html.startsWith('<!doctype html>\n')).toBe(true)
    expect(html).toContain('<title>Framework Shield report: pass</title>')
  })

  it('takes report.html from the file, and --report-html replaces it', async () => {
    write('framework-shield.config.json', '{ "report": { "html": "from-file.html" } }')
    const fromFile = capture()
    const fromFlag = capture()
    await run(['audit', 'out'], fromFile.io, { cwd: root })
    await run(['audit', 'out', '--report-html', 'from-flag.html'], fromFlag.io, { cwd: root })

    expect(fromFile.out()).toContain('HTML report written to from-file.html.')
    expect(fromFlag.out()).toContain('HTML report written to from-flag.html.')
    expect(existsSync(join(root, 'from-flag.html'))).toBe(true)
  })

  it('exits 2 for a path inside the audited directory, before auditing', async () => {
    const io = capture()
    expect(await run(['audit', 'out', '--report-html', 'out/r.html'], io.io, { cwd: root })).toBe(
      EXIT.usage,
    )
    expect(io.err()).toContain(
      'framework-shield: The HTML report path is inside the audited directory.\n',
    )
    expect(io.out()).toBe('')
  })

  it('exits 2 when the JSON and HTML reports have the same path', async () => {
    write('framework-shield.config.json', '{ "report": { "json": "r/same" } }')
    const io = capture()
    expect(await run(['audit', 'out', '--report-html', 'r/same'], io.io, { cwd: root })).toBe(
      EXIT.usage,
    )
    expect(io.err()).toContain(
      'framework-shield: The JSON report and the HTML report have the same path: r/same.\n',
    )
  })

  it('exits 1 when the HTML report cannot be written, keeping the JSON report', async () => {
    write('blocker', 'a file')
    const io = capture()
    expect(
      await run(
        ['audit', 'out', '--report-json', 'r.json', '--report-html', 'blocker/r.html'],
        io.io,
        {
          cwd: root,
        },
      ),
    ).toBe(EXIT.failed)

    expect(io.out()).toContain('JSON report written to r.json.')
    expect(io.out()).not.toContain('HTML report written')
    expect(io.err()).toMatch(
      /^framework-shield: The HTML report could not be written \(E[A-Z]+\)\.\n$/,
    )
  })

  // Symlinks need privileges on Windows.
  it.skipIf(process.platform === 'win32')(
    'exits 2 when the reports reach the same file through a symlink (POSIX only)',
    async () => {
      mkdirSync(join(root, 'reports'))
      symlinkSync(join(root, 'reports'), join(root, 'reports-alias'))
      const io = capture()
      expect(
        await run(
          ['audit', 'out', '--report-json', 'reports/fs', '--report-html', 'reports-alias/fs'],
          io.io,
          { cwd: root },
        ),
      ).toBe(EXIT.usage)
      expect(io.err()).toContain(
        'framework-shield: The JSON report and the HTML report have the same path: reports-alias/fs.\n',
      )
      expect(existsSync(join(root, 'reports', 'fs'))).toBe(false)
    },
  )

  it('accepts different paths in the same folder', async () => {
    const io = capture()
    expect(
      await run(
        ['audit', 'out', '--report-json', 'r/fs.json', '--report-html', 'r/fs.html'],
        io.io,
        {
          cwd: root,
        },
      ),
    ).toBe(EXIT.passed)
  })
})
