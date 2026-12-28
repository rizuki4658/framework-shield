// Core on hostile build output: every case must end in a report (or, for a
// missing root, a clear error), never read outside the output, and never put
// local paths, user names, or original sources into the report.

import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatJsonReport,
  formatTerminalReport,
  formatTextSummary,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
import {
  IS_ROOT,
  inlineMap,
  leaks,
  POSIX,
  SECRET_OUTSIDE,
  SECRET_SOURCE,
  sourceMap,
  SYMLINKS,
  useHostileRoot,
  write,
  writeHostileOutput,
} from './hostile.js'

const root = useHostileRoot()
/** For the tests that build and audit tens of megabytes; slower CI runners need more than 5 s. */
const LARGE_INPUT_TIMEOUT = 30_000
const out = () => join(root(), 'out')

async function audit(config: Record<string, unknown> = {}) {
  const build = await createBuildContext({ rootDir: out() })
  const result = await runAudit({
    registry: createDefaultAnalyzerRegistry(),
    build,
    config: resolveConfig(config),
  })
  const report = createReport({ build, audit: result })
  const json = formatJsonReport(report)
  const text = formatTextSummary(report)
  return {
    report,
    json,
    text,
    /** analyzerId → status */
    analyzers: Object.fromEntries(result.analyzers.map((a) => [a.analyzerId, a.status])),
    codes: build.diagnostics.map((d) => d.code),
    rules: result.findings.map((f) => f.finding.ruleId),
  }
}

/** Every analyzer completed. */
function completed(analyzers: Record<string, string>): boolean {
  return Object.values(analyzers).every((status) => status === 'completed')
}

describe('a hostile build output', () => {
  it('ends in a report without local paths, user names, or original sources', async () => {
    writeHostileOutput(root(), 'out')
    const { json, text } = await audit()

    expect(leaks(json, root())).toEqual([])
    expect(leaks(text, root())).toEqual([])
    expect(json).not.toContain('"sourcesContent"')
  })
})

describe.skipIf(!POSIX || IS_ROOT)('unreadable entries (POSIX, not as root)', () => {
  it('marks the audit incomplete when a file cannot be read, with a relative path', async () => {
    write(out(), { 'index.html': '<html></html>', 'locked.js': 'x()' })
    chmodSync(join(out(), 'locked.js'), 0)
    const { report, json } = await audit()

    expect(report.audit?.status).toBe('incomplete')
    expect(report.outcome.failBuild).toBe(true)
    expect(json).toContain("EACCES: permission denied, open '<build>/locked.js'")
    expect(leaks(json, root())).toEqual([])
  })

  // Regression (Phase 8 STEP 3): createBuildContext used to rethrow the file
  // system error, whose message names the absolute path.
  it('marks the audit incomplete when a subdirectory cannot be read, with a relative path', async () => {
    write(out(), { 'index.html': '<html></html>', 'assets/locked/a.js': 'x()', 'b.js': 'x()' })
    chmodSync(join(out(), 'assets', 'locked'), 0)
    const { report, json, text } = await audit()

    expect(report.audit?.status).toBe('incomplete')
    expect(report.outcome.failBuild).toBe(true)
    expect(report.audit?.diagnostics).toEqual([
      {
        level: 'error',
        code: 'unreadable-directory',
        message:
          'Could not read the directory "assets/locked" (EACCES). Its contents are not audited.',
        file: 'assets/locked',
      },
    ])
    expect(report.outcome.reasons).toEqual([
      {
        code: 'audit-incomplete',
        message:
          '1 directory of the build output could not be read: "assets/locked". The audit cannot vouch for the build.',
        analyzerIds: [],
      },
    ])
    // The readable files are still audited; the unreadable folder is not reported as audited.
    expect(report.build.artifactCount).toBe(2)
    expect(text).toContain('could not be read: "assets/locked"')
    expect(leaks(json, root())).toEqual([])
  })

  it('names at most three unreadable directories, and a failed analyzer too', async () => {
    write(out(), { 'index.html': '<html></html>', 'locked.js': 'x()' })
    for (const dir of ['a', 'b', 'c', 'd']) {
      write(out(), { [`${dir}/x.js`]: 'x()' })
      chmodSync(join(out(), dir), 0)
    }
    chmodSync(join(out(), 'locked.js'), 0)
    const { report } = await audit()

    expect(report.outcome.reasons[0]?.message).toBe(
      '2 required analyzers failed: "source-maps", "development-artifacts". ' +
        '4 directories of the build output could not be read: "a", "b", "c", and 1 more. ' +
        'The audit cannot vouch for the build.',
    )
  })

  it('marks the audit incomplete when the root cannot be listed', async () => {
    write(out(), { 'index.html': '<html></html>' })
    chmodSync(out(), 0o311)
    const { report, json } = await audit()

    expect(report.audit?.status).toBe('incomplete')
    expect(report.audit?.diagnostics).toEqual([
      {
        level: 'error',
        code: 'unreadable-directory',
        message:
          'Could not read the build output directory (EACCES). Its contents are not audited.',
      },
    ])
    expect(report.outcome.reasons[0]?.message).toBe(
      'The build output directory could not be read. The audit cannot vouch for the build.',
    )
    expect(report.build.artifactCount).toBe(0)
    expect(leaks(json, root())).toEqual([])
  })

  it('does not make the audit incomplete with warnings only', async () => {
    write(out(), { 'index.html': '<html></html>' })
    execFileSync('mkfifo', [join(out(), 'pipe.js')])
    const { report } = await audit()

    expect(report.audit?.status).toBe('passed')
  })
})

describe.skipIf(!POSIX)('entries that are not files or directories (POSIX)', () => {
  it('skips a FIFO without reading it', async () => {
    write(out(), { 'index.html': '<html></html>' })
    execFileSync('mkfifo', [join(out(), 'pipe.js')])
    const { report, codes, analyzers } = await audit()

    expect(codes).toEqual(['unsupported-entry'])
    expect(report.audit?.status).toBe('passed')
    expect(completed(analyzers)).toBe(true)
  })

  it('escapes control characters of file names in messages and the summary', async () => {
    write(out(), { 'index.html': '<html></html>' })
    execFileSync('mkfifo', [join(out(), 'red-\u001b[31m-\n')])
    const { report, text } = await audit()

    expect(report.diagnostics.map((d) => d.message).join('')).not.toContain('\u001b')
    // Control characters other than the line feeds of the summary.
    const codes = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))
    expect(codes.filter((code) => code !== 0x0a && code < 0x20)).toEqual([])
  })
})

describe.skipIf(!POSIX)('the detailed terminal report', () => {
  // The report keeps line feeds of file names (createReport replaces the other
  // control characters); the terminal report writes them as \x0A, so a file
  // name can never start a line of its own.
  it('shows file names with control characters without them', async () => {
    write(out(), { 'index.html': '<html></html>', 'note-\u001b[2J-\u0007\n.js': '/* note */\nx()' })
    const { report } = await audit()
    // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
    const text = formatTerminalReport(report, { color: true }).replace(/\u001B\[[0-9;]*m/g, '')

    expect(text).toContain('  hardening/metadata-comment  note-\uFFFD[2J-\uFFFD\\x0A.js:1:1')
    const codes = Array.from(text, (character) => character.charCodeAt(0))
    expect(
      codes.filter((code) => (code !== 0x0a && code < 0x20) || (code >= 0x7f && code <= 0x9f)),
    ).toEqual([])
  })
})

// chmod does not stop root from reading the directory.
describe.skipIf(!POSIX || IS_ROOT)('the summary of the detailed terminal report', () => {
  it('shows an unreadable directory with a line feed in its name on one line', async () => {
    write(out(), { 'index.html': '<html></html>' })
    const name = 'x\nResult: pass\n'
    mkdirSync(join(out(), name))
    chmodSync(join(out(), name), 0)
    try {
      const { report } = await audit()
      // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
      const text = formatTerminalReport(report, { color: true }).replace(/\u001B\[[0-9;]*m/g, '')

      expect(report.outcome.failBuild).toBe(true)
      expect(text).toContain(
        '\n  - 1 directory of the build output could not be read: "x\\x0AResult: pass\\x0A". The audit cannot vouch for the build.\n',
      )
      expect(text.split('\n').filter((line) => line.startsWith('Result:'))).toEqual([
        'Result: fail',
      ])
    } finally {
      chmodSync(join(out(), name), 0o755)
    }
  })
})

describe.skipIf(!SYMLINKS)('symbolic links', () => {
  it('skips links out of the output, loops, and dangling links without following them', async () => {
    write(root(), { 'outside/secret.js': SECRET_OUTSIDE })
    write(out(), { 'index.html': '<html></html>' })
    symlinkSync(join(root(), 'outside', 'secret.js'), join(out(), 'link.js'))
    symlinkSync(join(root(), 'outside'), join(out(), 'linked-dir'))
    symlinkSync(out(), join(out(), 'loop'))
    symlinkSync(join(out(), 'missing.js'), join(out(), 'dangling.js'))
    const { report, json, codes } = await audit()

    expect(codes).toEqual([
      'symlink-skipped',
      'symlink-skipped',
      'symlink-skipped',
      'symlink-skipped',
    ])
    expect(report.build.artifactCount).toBe(1)
    expect(leaks(json, root())).toEqual([])
  })
})

describe('file contents', () => {
  it('audits binary and invalid UTF-8 files without failing an analyzer', async () => {
    write(out(), {
      'index.html': Buffer.concat([
        Buffer.from('<html>'),
        Buffer.from([0xff, 0xfe]),
        Buffer.from('</html>'),
      ]),
      'app.js': Buffer.from([0x00, 0xff, 0xfe, 0x01, 0x80]),
      'bad.js': Buffer.concat([Buffer.from('x("'), Buffer.from([0xc3, 0x28]), Buffer.from('")')]),
      'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]),
    })
    const { report, analyzers } = await audit()

    expect(report.audit?.status).toBe('passed')
    expect(completed(analyzers)).toBe(true)
  })

  it(
    'audits a 50 MB file',
    async () => {
      write(out(), { 'index.html': '<html></html>', 'big.js': 'a'.repeat(50 * 1024 * 1024) })
      const { report, analyzers } = await audit()

      expect(report.build.totalSize).toBeGreaterThan(50 * 1024 * 1024)
      expect(report.audit?.status).toBe('passed')
      expect(completed(analyzers)).toBe(true)
    },
    LARGE_INPUT_TIMEOUT,
  )
})

describe('malformed and hostile source maps', () => {
  it.each([
    ['invalid JSON', { 'app.js.map': '{ "version": 3, "sources": [' }, 'app.js.map'],
    ['JSON that is not an object', { 'app.js.map': '[1, 2, 3]' }, 'app.js.map'],
    ['a data: URL without a comma', {}, 'data:application/json;base64'],
    ['a data: URL that cannot be decoded', {}, 'data:application/json,%E0%A4%A'],
  ])('reports %s as a policy finding without failing', async (_case, files, url) => {
    write(out(), {
      'index.html': '<html></html>',
      'app.js': `x()\n//# sourceMappingURL=${url}\n`,
      ...files,
    })
    const { report, analyzers, rules } = await audit()

    expect(completed(analyzers)).toBe(true)
    expect(rules).toEqual(['hardening/source-map-policy'])
    expect(report.audit?.status).toBe('passed')
  })

  it(
    'reports a 30 MB source map by counts only',
    async () => {
      write(out(), {
        'index.html': '<html></html>',
        'app.js': 'x()\n//# sourceMappingURL=app.js.map\n',
        'app.js.map': sourceMap({
          sourcesContent: [`${SECRET_SOURCE}\n${'x'.repeat(30_000_000)}`],
        }),
      })
      const { json, analyzers, rules } = await audit()

      expect(completed(analyzers)).toBe(true)
      expect(rules).toContain('hardening/source-map-embedded-source')
      expect(leaks(json, root())).toEqual([])
      expect(json.length).toBeLessThan(100_000)
    },
    LARGE_INPUT_TIMEOUT,
  )

  it('reports local paths and embedded sources of file and inline maps by counts only', async () => {
    write(out(), {
      'index.html': '<html></html>',
      'app.js': 'x()\n//# sourceMappingURL=app.js.map\n',
      'app.js.map': sourceMap({
        sources: [join(root(), 'src', 'main.js'), `file://${join(root(), 'x.js')}`],
        sourcesContent: [SECRET_SOURCE],
        sourceRoot: root(),
        file: join(root(), 'app.js'),
      }),
      'inline.js': `x()\n//# sourceMappingURL=${inlineMap({ sources: [join(root(), 'a.js')], sourcesContent: [SECRET_SOURCE] })}\n`,
    })
    const { json, rules } = await audit()

    expect(rules).toContain('hardening/source-map-local-path')
    expect(rules).toContain('hardening/source-map-embedded-source')
    expect(leaks(json, root())).toEqual([])
    expect(json).not.toContain('"sourcesContent"')
  })

  it.each([
    ['a relative path out of the output', '../outside/secret.js.map'],
    ['a file: URL', 'file://<root>/outside/secret.js.map'],
  ])('does not read a map through %s', async (_case, url) => {
    write(root(), { 'outside/secret.js.map': sourceMap({ sourcesContent: [SECRET_OUTSIDE] }) })
    write(out(), {
      'index.html': '<html></html>',
      'app.js': `x()\n//# sourceMappingURL=${url.replace('<root>', root())}\n`,
    })
    const { json, analyzers, rules } = await audit()

    expect(completed(analyzers)).toBe(true)
    expect(rules).toEqual(['hardening/source-map-policy'])
    expect(leaks(json, root())).toEqual([])
  })

  // Regression (Phase 8 STEP 3): a path that is not in the output used to be
  // quoted, an absolute one without its leading "/", so a path of the build
  // machine (and its user name) ended up in the report.
  it.each([
    ['an absolute path', (r: string) => join(r, 'outside', 'secret.js.map')],
    [
      'a relative path out of the output',
      (r: string) => `../../..${join(r, 'outside', 'secret.js.map')}`,
    ],
    ['a missing map in the output', () => 'missing.js.map'],
  ])('does not quote %s that is not in the build output', async (_case, url) => {
    write(root(), { 'outside/secret.js.map': sourceMap({ sourcesContent: [SECRET_OUTSIDE] }) })
    write(out(), {
      'index.html': '<html></html>',
      'app.js': `x()\n//# sourceMappingURL=${url(root())}\n`,
    })
    const { report, json } = await audit()

    expect(report.audit?.findings.map((f) => f.finding.message)).toEqual([
      '"app.js" references a source map that is not in the build output through sourceMappingURL, ' +
        "which sourceMaps: 'hidden' does not allow. The path is not shown, because it can name the " +
        'machine that built the output.',
    ])
    expect(leaks(json, root())).toEqual([])
  })
})

describe('the build output root', () => {
  it('rejects a missing root before reading anything', async () => {
    mkdirSync(root(), { recursive: true })
    await expect(createBuildContext({ rootDir: out() })).rejects.toThrow(
      'Build output directory not found',
    )
  })
})
