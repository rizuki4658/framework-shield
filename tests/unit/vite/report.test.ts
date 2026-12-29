import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigValidationError, REPORT_SCHEMA } from '@framework-shield/core'
import { frameworkShield } from '@framework-shield/vite'
import type { FrameworkShieldViteOptions } from '@framework-shield/vite'
import { Ajv } from 'ajv'
import { describe, expect, it } from 'vitest'
// Internal: the boundary check is tested directly for path edge cases.
import { isInside } from '../../../packages/vite/src/report-file.js'
import { htmlProblems } from '../helpers/html.js'
import { CLEAN, run, simulate, useTempRoot, write } from './harness.js'

const root = useTempRoot()
const validate = new Ajv({ strict: true, allErrors: true }).compile(REPORT_SCHEMA)
const COMMENTED = { ...CLEAN, 'assets/a.js': '/* note */\nx()' }

function readReport(path: string): { outcome: { failBuild: boolean }; audit: unknown } {
  return JSON.parse(readFileSync(join(root(), path), 'utf8')) as {
    outcome: { failBuild: boolean }
    audit: unknown
  }
}

function validationIssues(options: unknown): unknown {
  try {
    frameworkShield(options as FrameworkShieldViteOptions)
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError)
    return (error as ConfigValidationError).issues
  }
  return []
}

/** Every logged message and the error message, if any, for leak checks. */
async function outputOf(promise: Promise<unknown>, info: { mock: { calls: string[][] } }) {
  const error = await promise.then(
    () => '',
    (e: unknown) => (e as Error).message,
  )
  return [...info.mock.calls.map(([message]) => message), error].join('\n')
}

describe('report options', () => {
  it.each([undefined, {}, { report: undefined }, { report: {} }, { report: { json: 'r.json' } }])(
    'accepts %j',
    (options) => {
      expect(validationIssues(options)).toEqual([])
    },
  )

  it.each([
    ['a string', 'r.json', 'expected an object, received a value of type string.'],
    ['null', null, 'expected an object, received null.'],
    ['an array', ['r.json'], 'expected an object, received an array.'],
    ['a number', 1, 'expected an object, received 1.'],
    ['a class instance', new Map(), 'expected an object, received a value of type object.'],
  ])('rejects report as %s', (_case, report, message) => {
    expect(validationIssues({ report })).toEqual([{ path: 'report', message }])
  })

  it.each([
    ['empty', '', 'expected a non-empty path.'],
    ['whitespace only', '  \t', 'expected a non-empty path.'],
    ['a number', 1, 'expected a string, received 1.'],
    ['null', null, 'expected a string, received null.'],
    ['a boolean', true, 'expected a string, received true.'],
  ])('rejects report.json that is %s', (_case, json, message) => {
    expect(validationIssues({ report: { json } })).toEqual([{ path: 'report.json', message }])
  })

  it('rejects unknown keys in report', () => {
    expect(validationIssues({ report: { json: 'r.json', pdf: 'r.pdf' } })).toEqual([
      {
        path: 'report',
        message: 'unknown option "pdf". Valid options: "json", "brotli", "terminal", "html".',
      },
    ])
  })

  it('reports Core and adapter problems together, Core first', () => {
    expect(validationIssues({ failOn: 'urgent', report: { json: '' } })).toEqual([
      expect.objectContaining({ path: 'failOn' }),
      { path: 'report.json', message: 'expected a non-empty path.' },
    ])
  })

  it('keeps Core validation of unknown options', () => {
    const issues = validationIssues({ reports: {} }) as { path: string; message: string }[]

    expect(issues.map((issue) => issue.path)).toEqual(['(root)'])
    expect(issues[0]?.message).toContain('unknown option "reports"')
  })

  it('does not modify the options object', () => {
    const options = Object.freeze({
      failOn: 'medium' as const,
      report: Object.freeze({ json: 'r.json' }),
    })

    frameworkShield(options)

    expect(options).toEqual({ failOn: 'medium', report: { json: 'r.json' } })
  })
})

describe('the JSON report', () => {
  it('is written relative to the root, valid against the current schema (v2), without the report option', async () => {
    write(root(), 'dist', CLEAN)
    const { info, result } = await run(root(), { report: { json: 'reports/fs.json' } })

    await expect(result).resolves.toBeUndefined()
    const text = readFileSync(join(root(), 'reports/fs.json'), 'utf8')
    expect(validate(JSON.parse(text))).toBe(true)
    expect(JSON.parse(text)).toMatchObject({ schemaVersion: 2, outcome: { failBuild: false } })
    expect(text).not.toContain('reports/fs.json')
    expect(info.mock.calls.at(-1)).toEqual(['[framework-shield] Report written to reports/fs.json'])
  })

  it('forwards the Core options', async () => {
    write(root(), 'dist', COMMENTED)
    const { result } = await run(root(), {
      failOn: 'informational',
      report: { json: 'r.json' },
    })

    await expect(result).rejects.toThrow(/at or above "informational"/)
  })

  it('creates parent directories and replaces an existing report', async () => {
    write(root(), 'dist', CLEAN)
    write(root(), 'a/b/c', { 'r.json': 'old' })

    await (
      await run(root(), { report: { json: 'a/b/c/r.json' } })
    ).result

    expect(readReport('a/b/c/r.json').outcome.failBuild).toBe(false)
    expect(readdirSync(join(root(), 'a/b/c'))).toEqual(['r.json'])
  })

  it('is written before the audit fails the build', async () => {
    write(root(), 'dist', COMMENTED)
    const { info, result } = await run(root(), {
      failOn: 'informational',
      report: { json: 'r.json' },
    })

    await expect(result).rejects.toThrow(
      '[framework-shield] Build failed: The audit found 1 finding at or above "informational".',
    )
    expect(readReport('r.json').outcome.failBuild).toBe(true)
    expect(info.mock.calls.map(([m]) => m)).toContain('[framework-shield] Report written to r.json')
  })

  it('fails the build when it cannot be written, and does not claim it was', async () => {
    write(root(), 'dist', CLEAN)
    mkdirSync(join(root(), 'reports', 'r.json'), { recursive: true })
    const { info, result } = await run(root(), { report: { json: 'reports/r.json' } })

    await expect(result).rejects.toThrow(
      /^\[framework-shield\] Build failed: The JSON report could not be written to "reports\/r\.json" \(E[A-Z]+\)\.$/,
    )
    expect(info.mock.calls.map(([m]) => m).join('\n')).not.toContain('Report written')
    expect(readdirSync(join(root(), 'reports'))).toEqual(['r.json'])
  })

  it('fails the build when its parent directory cannot be created', async () => {
    write(root(), 'dist', CLEAN)
    write(root(), '.', { blocker: 'a file' })
    const { result } = await run(root(), { report: { json: 'blocker/r.json' } })

    await expect(result).rejects.toThrow(
      /could not be written to "blocker\/r\.json" \(E[A-Z]+\)\.$/,
    )
  })

  it('keeps both reasons when the audit and the report fail', async () => {
    write(root(), 'dist', COMMENTED)
    write(root(), '.', { blocker: 'a file' })
    const { result } = await run(root(), {
      failOn: 'informational',
      report: { json: 'blocker/r.json' },
    })

    await expect(result).rejects.toThrow(
      /^\[framework-shield\] Build failed: The audit found 1 finding at or above "informational"\. The JSON report could not be written to "blocker\/r\.json" \(E[A-Z]+\)\.$/,
    )
  })

  it('never shows absolute paths in logs or errors', async () => {
    write(root(), 'dist', COMMENTED)
    write(root(), '.', { blocker: 'a file' })
    const failed = await run(root(), {
      failOn: 'informational',
      report: { json: 'blocker/r.json' },
    })
    const written = await run(root(), { report: { json: '../outside/r.json' } })
    const output = [
      await outputOf(failed.result, failed.info),
      await outputOf(written.result, written.info),
    ].join('\n')

    expect(output).toContain('Report written to ../outside/r.json')
    expect(output).not.toContain(root())
    expect(output).not.toContain(tmpdir())
  })
})

describe('report destinations', () => {
  async function configResolved(
    json: string,
    build: { outDir?: string; publicDir?: string | false } = {},
  ) {
    await simulate(root(), { report: { json } }).configResolved(build)
  }

  it.each([
    ['dist/r.json', {}, '"dist/r.json" is inside build.outDir ("dist")'],
    ['dist', {}, '"dist" is inside build.outDir ("dist")'],
    ['./dist/../dist/x/r.json', {}, '"dist/x/r.json" is inside build.outDir ("dist")'],
    ['out/r.json', { outDir: 'out' }, '"out/r.json" is inside build.outDir ("out")'],
    ['public/r.json', {}, '"public/r.json" is inside publicDir ("public")'],
    ['static/r.json', { publicDir: 'static' }, '"static/r.json" is inside publicDir ("static")'],
  ])('rejects %s before the build', async (json, build, message) => {
    const error: unknown = await configResolved(json, build).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ConfigValidationError)
    expect((error as ConfigValidationError).issues).toEqual([
      {
        path: 'report.json',
        message: `${message}, which is deployed. Choose a path outside of it.`,
      },
    ])
  })

  it.each([
    ['dist-report/r.json', {}],
    ['dist.json', {}],
    ['distribution/r.json', {}],
    ['publication/r.json', {}],
    ['public/r.json', { publicDir: false }],
    ['../r.json', {}],
  ] as const)('accepts %s', async (json, build) => {
    await expect(configResolved(json, build)).resolves.toBeUndefined()
  })

  it('compares path segments, not string prefixes', () => {
    expect(isInside('/a/dist', '/a/dist')).toBe(true)
    expect(isInside('/a/dist', '/a/dist/r.json')).toBe(true)
    expect(isInside('/a/dist', '/a/dist-report/r.json')).toBe(false)
    expect(isInside('/a/dist', '/a/distr.json')).toBe(false)
    expect(isInside('/a/dist', '/a/..dist/r.json')).toBe(false)
    expect(isInside('/a/dist', '/a/r.json')).toBe(false)
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a path through a symlink into the output directory (POSIX only)',
    async () => {
      mkdirSync(join(root(), 'dist'))
      symlinkSync(join(root(), 'dist'), join(root(), 'reports'))

      await expect(configResolved('reports/r.json')).rejects.toThrow(
        '"reports/r.json" is inside build.outDir ("dist")',
      )
    },
  )

  it.skipIf(process.platform === 'win32')(
    'rejects a path through a symlinked parent that does not exist yet (POSIX only)',
    async () => {
      mkdirSync(join(root(), 'dist'))
      symlinkSync(join(root(), 'dist'), join(root(), 'link'))

      await expect(configResolved('link/new/dir/r.json')).rejects.toThrow(/is inside build\.outDir/)
    },
  )

  it('checks the output directory of the build environment again', async () => {
    write(root(), 'out', CLEAN)
    const { info, result } = await run(
      root(),
      { report: { json: 'out/r.json' } },
      {
        consumer: 'client',
        environment: { outDir: 'out' },
      },
    )

    await expect(result).rejects.toThrow(
      '[framework-shield] Build failed: The JSON report was not written: "out/r.json" is inside ' +
        'build.outDir ("out"), which is deployed. Choose a path outside of it.',
    )
    expect(info.mock.calls[0]?.[0]).toContain('Framework Shield')
    expect(existsSync(join(root(), 'out', 'r.json'))).toBe(false)
  })
})

describe('skipped builds and the report', () => {
  it.each([
    ['a build error', {}, new Error('syntax'), 'the build failed'],
    ['a server build', { consumer: 'server' }, undefined, '"server" build'],
    ['build.write false', { write: false }, undefined, 'build.write is false'],
  ] as const)(
    'neither writes nor deletes the report on %s',
    async (_case, build, error, reason) => {
      write(root(), 'dist', CLEAN)
      write(root(), '.', { 'r.json': 'previous' })
      const { info, result } = await run(root(), { report: { json: 'r.json' } }, build, error)

      await expect(result).resolves.toBeUndefined()
      expect(readFileSync(join(root(), 'r.json'), 'utf8')).toBe('previous')
      expect(info.mock.calls).toEqual([
        [
          expect.stringMatching(
            new RegExp(
              `^\\[framework-shield\\] Audit skipped: .*${reason}.* The JSON report was not updated\\.$`,
            ),
          ),
        ],
      ])
    },
  )

  it('neither writes nor deletes the report with audit: false', async () => {
    write(root(), 'dist', CLEAN)
    const { info, result } = await run(root(), { audit: false, report: { json: 'r.json' } })

    await expect(result).resolves.toBeUndefined()
    expect(existsSync(join(root(), 'r.json'))).toBe(false)
    expect(info.mock.calls).toEqual([
      [
        '[framework-shield] Audit skipped: audit is disabled in the Framework Shield options. ' +
          'The JSON report was not updated.',
      ],
    ])
  })
})

describe('several client environments', () => {
  it('write the same path; the last one completed wins', async () => {
    write(root(), 'dist/a', COMMENTED)
    write(root(), 'dist/b', CLEAN)
    const vite = simulate(root(), { report: { json: 'r.json' } })
    await vite.configResolved()

    await vite.closeBundle({ consumer: 'client', outDir: 'dist/a' })
    const first = readReport('r.json')
    await vite.closeBundle({ consumer: 'client', outDir: 'dist/b' })
    const last = readReport('r.json')

    expect(first.audit).toMatchObject({ findings: [expect.anything()] })
    expect(last.audit).toMatchObject({ findings: [] })
    expect(vite.info.mock.calls.filter(([m]) => m.includes('Report written'))).toHaveLength(2)
  })
})

describe('report.brotli and the report metrics', () => {
  it.each<[string, unknown, string]>([
    ['a string', 'yes', 'expected a boolean, received a value of type string.'],
    ['a number', 1, 'expected a boolean, received 1.'],
  ])('rejects report.brotli that is %s', (_case, brotli, message) => {
    expect(validationIssues({ report: { json: 'r.json', brotli } })).toEqual([
      { path: 'report.brotli', message },
    ])
  })

  interface Metrics {
    runtime: { brotliQuality?: number }
    all: { artifacts: number; raw: number; gzip: number; brotli?: number }
  }
  const metricsOf = (path: string) =>
    (JSON.parse(readFileSync(join(root(), path), 'utf8')) as { metrics?: Metrics }).metrics

  it('measures raw and gzip sizes, without Brotli by default', async () => {
    write(root(), 'dist', CLEAN)
    const { result } = await run(root(), { report: { json: 'r.json' } })

    await expect(result).resolves.toBeUndefined()
    const metrics = metricsOf('r.json')
    expect(Object.keys(metrics?.all ?? {})).toEqual(['artifacts', 'raw', 'gzip'])
    expect(metrics?.all.artifacts).toBe(2)
    expect(metrics?.runtime.brotliQuality).toBeUndefined()
  })

  it.each<[string, FrameworkShieldViteOptions]>([
    ['report.brotli', { report: { json: 'r.json', brotli: true } }],
    [
      'budgets.compression "brotli"',
      { budgets: { compression: 'brotli' }, report: { json: 'r.json' } },
    ],
  ])('measures Brotli sizes with %s', async (_case, options) => {
    write(root(), 'dist', CLEAN)
    const { result } = await run(root(), options)

    await expect(result).resolves.toBeUndefined()
    const metrics = metricsOf('r.json')
    expect(metrics?.all.brotli).toBeGreaterThan(0)
    expect(metrics?.runtime.brotliQuality).toBe(11)
    expect(validate(JSON.parse(readFileSync(join(root(), 'r.json'), 'utf8')))).toBe(true)
  })

  it('keeps Brotli off with report.brotli: false', async () => {
    write(root(), 'dist', CLEAN)
    const { result } = await run(root(), { report: { json: 'r.json', brotli: false } })

    await expect(result).resolves.toBeUndefined()
    expect(metricsOf('r.json')?.all.brotli).toBeUndefined()
  })
})

describe('report.terminal', () => {
  it.each<[string, unknown, string]>([
    ['an unknown mode', 'verbose', 'expected "summary" or "detailed", received "verbose".'],
    ['a boolean', true, 'expected "summary" or "detailed", received true.'],
    ['an array', ['detailed'], 'expected "summary" or "detailed", received an array.'],
  ])('rejects report.terminal that is %s', (_case, terminal, message) => {
    expect(validationIssues({ report: { terminal } })).toEqual([
      { path: 'report.terminal', message },
    ])
  })

  it.each([{ report: { terminal: 'summary' } }, { report: { terminal: 'detailed' } }])(
    'accepts %j',
    (options) => {
      expect(validationIssues(options)).toEqual([])
    },
  )

  it.each<[string, FrameworkShieldViteOptions | undefined]>([
    ['by default', undefined],
    ['with report.terminal "summary"', { report: { terminal: 'summary' } }],
  ])('logs the text summary %s', async (_case, options) => {
    write(root(), 'dist', COMMENTED)
    const { info, result } = await run(root(), options)

    await expect(result).resolves.toBeUndefined()
    expect(info.mock.calls).toEqual([
      [
        [
          'Framework Shield',
          'Audit: passed (fail on: critical)',
          'Findings: 1 (critical 0, high 0, medium 0, low 0, informational 1)',
          'Optimization: not run',
          'Result: pass',
        ].join('\n'),
      ],
    ])
  })

  it('logs the detailed report with report.terminal "detailed", without color', async () => {
    write(root(), 'dist', COMMENTED)
    const { info, result } = await run(root(), { report: { terminal: 'detailed' } })

    await expect(result).resolves.toBeUndefined()
    const logged = info.mock.calls.map(([message]) => message).join('\n')
    expect(logged).toMatch(
      /^Framework Shield\n[\s\S]*\nResult: pass\n\nInformational \(1\)\n {2}hardening\/metadata-comment {2}assets\/a\.js:1:1\n/,
    )
    expect(logged).toContain('\n\nBundle without source maps (gzip level 9, Brotli not measured)\n')
    expect(logged).not.toContain('\u001B')
    expect(logged.endsWith('\n')).toBe(false)
  })
})

describe('report.html', () => {
  const readText = (path: string) => readFileSync(join(root(), path), 'utf8')

  it.each<[string, unknown, string]>([
    ['a number', 1, 'expected a string, received 1.'],
    ['an empty path', ' ', 'expected a non-empty path.'],
  ])('rejects report.html that is %s', (_case, html, message) => {
    expect(validationIssues({ report: { html } })).toEqual([{ path: 'report.html', message }])
  })

  it('writes the HTML report after the JSON report, relative to the root', async () => {
    write(root(), 'dist', COMMENTED)
    const { info, result } = await run(root(), {
      report: { json: 'reports/fs.json', html: 'reports/fs.html' },
    })

    await expect(result).resolves.toBeUndefined()
    const html = readText('reports/fs.html')
    expect(html.startsWith('<!doctype html>\n')).toBe(true)
    expect(htmlProblems(html)).toEqual([])
    expect(html).toContain('<code>hardening/metadata-comment</code>')
    expect(info.mock.calls.slice(-2)).toEqual([
      ['[framework-shield] Report written to reports/fs.json'],
      ['[framework-shield] Report written to reports/fs.html'],
    ])
  })

  it('writes the HTML report alone, and before the audit fails the build', async () => {
    write(root(), 'dist', COMMENTED)
    const { result } = await run(root(), { failOn: 'informational', report: { html: 'r.html' } })

    await expect(result).rejects.toThrow(/at or above "informational"/)
    expect(readText('r.html')).toContain('<p class="result fail">Result: <strong>fail</strong></p>')
    expect(existsSync(join(root(), 'r.json'))).toBe(false)
  })

  it('fails the build when it cannot be written, after writing the JSON report', async () => {
    write(root(), 'dist', CLEAN)
    write(root(), '.', { blocker: 'a file' })
    const { result } = await run(root(), {
      report: { json: 'r.json', html: 'blocker/r.html' },
    })

    await expect(result).rejects.toThrow(
      /^\[framework-shield\] Build failed: The HTML report could not be written to "blocker\/r\.html" \(E[A-Z]+\)\.$/,
    )
    expect(readReport('r.json').outcome.failBuild).toBe(false)
  })

  it.each([
    ['dist/r.html', '"dist/r.html" is inside build.outDir ("dist")'],
    ['public/r.html', '"public/r.html" is inside publicDir ("public")'],
  ])('rejects %s before the build', async (html, message) => {
    const error: unknown = await simulate(root(), { report: { html } })
      .configResolved({})
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ConfigValidationError)
    expect((error as ConfigValidationError).issues).toEqual([
      {
        path: 'report.html',
        message: `${message}, which is deployed. Choose a path outside of it.`,
      },
    ])
  })

  it('rejects the same file for report.json and report.html', async () => {
    const error: unknown = await simulate(root(), {
      report: { json: 'reports/fs', html: './reports/../reports/fs' },
    })
      .configResolved({})
      .catch((e: unknown) => e)

    expect((error as ConfigValidationError).issues).toEqual([
      {
        path: 'report.html',
        message:
          'report.json and report.html are the same file "reports/fs". Choose two different paths.',
      },
    ])
  })

  it('reports both reports inside the output together', async () => {
    const error: unknown = await simulate(root(), {
      report: { json: 'dist/r.json', html: 'dist/r.html' },
    })
      .configResolved({})
      .catch((e: unknown) => e)

    expect((error as ConfigValidationError).issues.map((issue) => issue.path)).toEqual([
      'report.json',
      'report.html',
    ])
  })

  it('neither writes nor deletes the HTML report on a skipped build', async () => {
    write(root(), 'dist', CLEAN)
    write(root(), '.', { 'r.html': 'previous' })
    const { info, result } = await run(root(), {
      audit: false,
      report: { json: 'r.json', html: 'r.html' },
    })

    await expect(result).resolves.toBeUndefined()
    expect(readText('r.html')).toBe('previous')
    expect(info.mock.calls).toEqual([
      [
        '[framework-shield] Audit skipped: audit is disabled in the Framework Shield options. ' +
          'The JSON report was not updated. The HTML report was not updated.',
      ],
    ])
  })

  // Symlinks need privileges on Windows.
  it.skipIf(process.platform === 'win32')(
    'rejects report.json and report.html that reach the same file through a symlink (POSIX only)',
    async () => {
      mkdirSync(join(root(), 'reports'))
      symlinkSync(join(root(), 'reports'), join(root(), 'reports-alias'))
      const error: unknown = await simulate(root(), {
        report: { json: 'reports/fs', html: 'reports-alias/fs' },
      })
        .configResolved({})
        .catch((e: unknown) => e)

      expect((error as ConfigValidationError).issues).toEqual([
        {
          path: 'report.html',
          message:
            'report.json and report.html are the same file "reports-alias/fs". Choose two different paths.',
        },
      ])
    },
  )

  it.skipIf(process.platform === 'win32')(
    'checks again before writing, when a symlink appears after the check (POSIX only)',
    async () => {
      write(root(), 'dist', CLEAN)
      mkdirSync(join(root(), 'reports'))
      const vite = simulate(root(), { report: { json: 'reports/fs', html: 'alias/fs' } })
      await vite.configResolved({})
      symlinkSync(join(root(), 'reports'), join(root(), 'alias'))
      const result = vite.closeBundle({})

      await expect(result).rejects.toThrow(
        '[framework-shield] Build failed: The HTML report was not written: report.json and ' +
          'report.html are the same file "alias/fs". Choose two different paths.',
      )
      expect(readReport('reports/fs').outcome.failBuild).toBe(false)
    },
  )
})
