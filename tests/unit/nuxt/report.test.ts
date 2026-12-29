import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigValidationError, REPORT_SCHEMA } from '@framework-shield/core'
import { Ajv } from 'ajv'
import { describe, expect, it } from 'vitest'
// Internal: the messages of both adapters, which must not drift apart.
import { MESSAGES as NUXT } from '../../../packages/nuxt/src/messages.js'
import { MESSAGES as VITE } from '../../../packages/vite/src/messages.js'
import { htmlProblems } from '../helpers/html.js'
import { build as buildIn, CLEAN, COMMENTED, useTempRoot, write as writeIn } from './harness.js'
import type { Run } from './harness.js'

const root = useTempRoot()
const write = (dir: string, files: Record<string, string>) => {
  writeIn(root(), dir, files)
}
const build = (run: Run = {}) => buildIn(root(), run)
const validate = new Ajv({ strict: true, allErrors: true }).compile(REPORT_SCHEMA)

function readReport(path: string): { schemaVersion: number; outcome: { failBuild: boolean } } {
  return JSON.parse(readFileSync(join(root(), path), 'utf8')) as {
    schemaVersion: number
    outcome: { failBuild: boolean }
  }
}

async function issues(run: Run): Promise<unknown> {
  const error: unknown = await build(run).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(ConfigValidationError)
  return (error as ConfigValidationError).issues
}

describe('report options', () => {
  it('uses the same messages as the Vite plugin', () => {
    for (const key of [
      'reportNotObject',
      'reportUnknownOption',
      'reportJsonNotString',
      'reportJsonEmpty',
      'reportInsideDeployed',
      'reportNotUpdated',
      'reportWritten',
      'reportWriteFailed',
      'reportNotWritten',
    ] as const) {
      expect(NUXT[key]).toBe(VITE[key])
    }
  })

  it.each([
    ['a string', 'r.json', 'report', 'expected an object, received a value of type string.'],
    ['an array', ['r.json'], 'report', 'expected an object, received an array.'],
    ['null', null, 'report', 'expected an object, received null.'],
  ])('rejects report as %s', async (_case, report, path, message) => {
    expect(await issues({ options: { report } as never })).toEqual([{ path, message }])
  })

  it.each([
    ['empty', '', 'expected a non-empty path.'],
    ['whitespace only', ' \t', 'expected a non-empty path.'],
    ['a number', 1, 'expected a string, received 1.'],
  ])('rejects report.json that is %s', async (_case, json, message) => {
    expect(await issues({ options: { report: { json } } as never })).toEqual([
      { path: 'report.json', message },
    ])
  })

  it('rejects unknown keys, after Core problems', async () => {
    expect(
      await issues({
        options: { failOn: 'urgent', report: { json: 'r.json', pdf: 'x' } } as never,
      }),
    ).toEqual([
      expect.objectContaining({ path: 'failOn' }),
      {
        path: 'report',
        message: 'unknown option "pdf". Valid options: "json", "brotli", "terminal", "html".',
      },
    ])
  })

  it('does not modify the options', async () => {
    write('.output/public', CLEAN)
    const options = Object.freeze({ report: Object.freeze({ json: 'r.json' }) })

    await (
      await build({ options })
    ).compiled

    expect(options).toEqual({ report: { json: 'r.json' } })
  })
})

describe('the JSON report', () => {
  it('is written relative to the root, valid against the current schema (v2)', async () => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ options: { report: { json: 'reports/fs.json' } } })

    await expect(compiled).resolves.toBeUndefined()
    expect(validate(readReport('reports/fs.json'))).toBe(true)
    expect(readReport('reports/fs.json')).toMatchObject({
      schemaVersion: 2,
      outcome: { failBuild: false },
    })
    expect(readFileSync(join(root(), 'reports/fs.json'), 'utf8')).not.toContain('reports/fs.json')
    expect(printed.at(-1)).toEqual({
      type: 'info',
      message: '[framework-shield] Report written to reports/fs.json',
    })
  })

  it('is written before the audit fails the build', async () => {
    write('.output/public', COMMENTED)
    const { compiled } = await build({
      options: { failOn: 'informational', report: { json: 'r.json' } },
    })

    await expect(compiled).rejects.toThrow(
      '[framework-shield] Build failed: The audit found 1 finding at or above "informational".',
    )
    expect(readReport('r.json').outcome.failBuild).toBe(true)
  })

  it('fails a passing build when it cannot be written', async () => {
    write('.output/public', CLEAN)
    write('.', { blocker: 'a file' })
    const { printed, compiled } = await build({ options: { report: { json: 'blocker/r.json' } } })

    await expect(compiled).rejects.toThrow(
      /^\[framework-shield\] Build failed: The JSON report could not be written to "blocker\/r\.json" \(E[A-Z]+\)\.$/,
    )
    expect(printed.map((p) => p.message).join('\n')).not.toContain('Report written')
  })

  it('keeps both reasons, the audit first', async () => {
    write('.output/public', COMMENTED)
    write('.', { blocker: 'a file' })
    const { compiled } = await build({
      options: { failOn: 'informational', report: { json: 'blocker/r.json' } },
    })

    await expect(compiled).rejects.toThrow(
      /^\[framework-shield\] Build failed: The audit found 1 finding at or above "informational"\. The JSON report could not be written to "blocker\/r\.json" \(E[A-Z]+\)\.$/,
    )
  })

  it('never shows absolute paths in logs or errors', async () => {
    write('.output/public', COMMENTED)
    write('.', { blocker: 'a file' })
    const failed = await build({
      options: { failOn: 'informational', report: { json: 'blocker/r.json' } },
    })
    const error = await failed.compiled.then(
      () => '',
      (e: unknown) => (e as Error).message,
    )
    const rejected = await build({ options: { report: { json: '.output/r.json' } } }).then(
      () => '',
      (e: unknown) => (e as Error).message,
    )
    const output = [...failed.printed.map((p) => p.message), error, rejected].join('\n')

    expect(output).toContain('blocker/r.json')
    expect(output).toContain('.output/r.json')
    expect(output).not.toContain(root())
    expect(output).not.toContain(tmpdir())
  })
})

describe('report destinations', () => {
  it.each([
    ['.output/r.json', '"nitro.output.dir" ', '".output"'],
    ['.output/nitro.json', '"nitro.output.dir" ', '".output"'],
    ['.output/public/r.json', '"nitro.output.dir" ', '".output"'],
    ['.output/server/chunks/r.json', '"nitro.output.dir" ', '".output"'],
    ['.output', '"nitro.output.dir" ', '".output"'],
    ['public/r.json', '"dir.public" ', '"public"'],
    ['public/nested/r.json', '"dir.public" ', '"public"'],
    ['.nuxt/dist/client/_nuxt/r.json', '"nitro.publicAssets" ', '".nuxt/dist/client/_nuxt"'],
  ])('rejects %s at nitro:init, before the build', async (json, option, dir) => {
    const shown = json === '.output' ? '.output' : json
    expect(await issues({ options: { report: { json } } })).toEqual([
      {
        path: 'report.json',
        message: `"${shown}" is inside ${option.slice(1, -2)} (${dir}), which is deployed. Choose a path outside of it.`,
      },
    ])
  })

  it('names the source public directory on Nuxt 4, where dir.public is absolute', async () => {
    const result = await issues({
      dirPublic: join(root(), 'public'),
      options: { report: { json: 'public/r.json' } },
    })

    expect(JSON.stringify(result)).toContain('is inside dir.public (\\"public\\")')
  })

  it.each([
    '.output-reports/r.json',
    '.outputs/r.json',
    'public-report/r.json',
    'publication/r.json',
    'reports/r.json',
    '.nuxt/r.json',
    '../r.json',
  ])('accepts %s', async (json) => {
    write('.output/public', CLEAN)
    const { compiled } = await build({ options: { report: { json } } })

    await expect(compiled).resolves.toBeUndefined()
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a path through a symlink into the output (POSIX only)',
    async () => {
      mkdirSync(join(root(), '.output'))
      symlinkSync(join(root(), '.output'), join(root(), 'reports'))

      expect(
        JSON.stringify(await issues({ options: { report: { json: 'reports/r.json' } } })),
      ).toContain('is inside nitro.output.dir')
    },
  )

  it('checks again at compiled, before writing', async () => {
    write('.output/public', CLEAN)
    write('dist/public', CLEAN)
    const { printed, compiled } = await build({
      options: { report: { json: 'dist/r.json' } },
      // A module that changes the output directory after nitro:init.
      beforeCompiled: (nitro) => {
        nitro.options.output.dir = join(root(), 'dist')
      },
    })

    await expect(compiled).rejects.toThrow(
      '[framework-shield] Build failed: The JSON report was not written: "dist/r.json" is ' +
        'inside nitro.output.dir ("dist"), which is deployed. Choose a path outside of it.',
    )
    expect(printed[0]?.message).toContain('Framework Shield')
    expect(existsSync(join(root(), 'dist', 'r.json'))).toBe(false)
  })
})

describe('skipped audits and the report', () => {
  it.each([
    ['audit: false', { options: { audit: false, report: { json: 'r.json' } } }],
    ['noPublicDir', { noPublicDir: true, options: { report: { json: 'r.json' } } }],
  ] as const)('neither writes nor deletes the report with %s', async (_case, run) => {
    write('.', { 'r.json': 'previous' })
    const { printed, compiled } = await build(run)

    await expect(compiled).resolves.toBeUndefined()
    expect(readFileSync(join(root(), 'r.json'), 'utf8')).toBe('previous')
    expect(printed).toEqual([
      {
        type: 'info',
        message: expect.stringMatching(
          /^\[framework-shield\] Audit skipped: .* The JSON report was not updated\.$/,
        ) as unknown,
      },
    ])
  })

  it('keeps the report when the build fails before compiled', async () => {
    write('.', { 'r.json': 'previous' })
    const { printed, compiled } = await build({
      options: { report: { json: 'r.json' } },
      stopBeforeCompiled: true,
    })

    await compiled
    expect(readFileSync(join(root(), 'r.json'), 'utf8')).toBe('previous')
    expect(printed).toEqual([])
  })
})

describe('report.brotli and the report metrics', () => {
  it.each<[string, unknown, string]>([
    ['a string', 'yes', 'expected a boolean, received a value of type string.'],
    ['a number', 1, 'expected a boolean, received 1.'],
  ])('rejects report.brotli that is %s', async (_case, brotli, message) => {
    expect(await issues({ options: { report: { json: 'r.json', brotli } } as never })).toEqual([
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
    write('.output/public', CLEAN)
    const { compiled } = await build({ options: { report: { json: 'r.json' } } })

    await expect(compiled).resolves.toBeUndefined()
    const metrics = metricsOf('r.json')
    expect(Object.keys(metrics?.all ?? {})).toEqual(['artifacts', 'raw', 'gzip'])
    expect(metrics?.all.artifacts).toBe(3)
    expect(metrics?.runtime.brotliQuality).toBeUndefined()
  })

  it.each<[string, Record<string, unknown>]>([
    ['report.brotli', { report: { json: 'r.json', brotli: true } }],
    [
      'budgets.compression "brotli"',
      { budgets: { compression: 'brotli' }, report: { json: 'r.json' } },
    ],
  ])('measures Brotli sizes with %s', async (_case, options) => {
    write('.output/public', CLEAN)
    const { compiled } = await build({ options: options as never })

    await expect(compiled).resolves.toBeUndefined()
    const metrics = metricsOf('r.json')
    expect(metrics?.all.brotli).toBeGreaterThan(0)
    expect(metrics?.runtime.brotliQuality).toBe(11)
    expect(validate(readReport('r.json'))).toBe(true)
  })
})

describe('report.terminal', () => {
  it.each<[string, unknown, string]>([
    ['an unknown mode', 'verbose', 'expected "summary" or "detailed", received "verbose".'],
    ['a boolean', true, 'expected "summary" or "detailed", received true.'],
    ['an array', ['detailed'], 'expected "summary" or "detailed", received an array.'],
  ])('rejects report.terminal that is %s', async (_case, terminal, message) => {
    expect(await issues({ options: { report: { terminal } } as never })).toEqual([
      { path: 'report.terminal', message },
    ])
  })

  it('prints the text summary by default', async () => {
    write('.output/public', COMMENTED)
    const { printed, compiled } = await build({ options: { report: { terminal: 'summary' } } })

    await expect(compiled).resolves.toBeUndefined()
    expect(printed.map((p) => p.message)).toEqual([
      [
        'Framework Shield',
        'Audit: passed (fail on: critical)',
        'Findings: 1 (critical 0, high 0, medium 0, low 0, informational 1)',
        'Optimization: not run',
        'Result: pass',
      ].join('\n'),
    ])
  })

  it('prints the detailed report with report.terminal "detailed", without color', async () => {
    write('.output/public', COMMENTED)
    const { printed, compiled } = await build({ options: { report: { terminal: 'detailed' } } })

    await expect(compiled).resolves.toBeUndefined()
    const logged = printed.map((p) => p.message).join('\n')
    expect(logged).toMatch(
      /^Framework Shield\n[\s\S]*\nResult: pass\n\nInformational \(1\)\n {2}hardening\/metadata-comment {2}_nuxt\/entry\.js:1:1\n/,
    )
    expect(logged).toContain('\n\nBundle without source maps (gzip level 9, Brotli not measured)\n')
    expect(logged).not.toContain('\u001B')
  })
})

describe('report.html', () => {
  const readText = (path: string) => readFileSync(join(root(), path), 'utf8')

  it.each<[string, unknown, string]>([
    ['a number', 1, 'expected a string, received 1.'],
    ['an empty path', ' ', 'expected a non-empty path.'],
  ])('rejects report.html that is %s', async (_case, html, message) => {
    expect(await issues({ options: { report: { html } } as never })).toEqual([
      { path: 'report.html', message },
    ])
  })

  it('writes the HTML report after the JSON report, relative to the root', async () => {
    write('.output/public', COMMENTED)
    const { printed, compiled } = await build({
      options: { report: { json: 'reports/fs.json', html: 'reports/fs.html' } },
    })

    await expect(compiled).resolves.toBeUndefined()
    const html = readText('reports/fs.html')
    expect(htmlProblems(html)).toEqual([])
    expect(html).toContain('<code>hardening/metadata-comment</code>')
    expect(printed.slice(-2).map((p) => p.message)).toEqual([
      '[framework-shield] Report written to reports/fs.json',
      '[framework-shield] Report written to reports/fs.html',
    ])
  })

  it('fails the build when it cannot be written, after writing the JSON report', async () => {
    write('.output/public', CLEAN)
    write('.', { blocker: 'a file' })
    const { compiled } = await build({
      options: { report: { json: 'r.json', html: 'blocker/r.html' } },
    })

    await expect(compiled).rejects.toThrow(
      /^\[framework-shield\] Build failed: The HTML report could not be written to "blocker\/r\.html" \(E[A-Z]+\)\.$/,
    )
    expect(existsSync(join(root(), 'r.json'))).toBe(true)
  })

  it('rejects a path inside the output at nitro:init, before the build', async () => {
    expect(await issues({ options: { report: { html: '.output/r.html' } } })).toEqual([
      {
        path: 'report.html',
        message:
          '".output/r.html" is inside nitro.output.dir (".output"), which is deployed. Choose a path outside of it.',
      },
    ])
  })

  it('rejects the same file for report.json and report.html', async () => {
    expect(
      await issues({ options: { report: { json: 'reports/fs', html: './reports/fs' } } }),
    ).toEqual([
      {
        path: 'report.html',
        message:
          'report.json and report.html are the same file "reports/fs". Choose two different paths.',
      },
    ])
  })

  it('checks again at compiled, before writing', async () => {
    write('.output/public', CLEAN)
    write('dist/public', CLEAN)
    const { compiled } = await build({
      options: { report: { html: 'dist/r.html' } },
      beforeCompiled: (nitro) => {
        nitro.options.output.dir = join(root(), 'dist')
      },
    })

    await expect(compiled).rejects.toThrow(
      '[framework-shield] Build failed: The HTML report was not written: "dist/r.html" is ' +
        'inside nitro.output.dir ("dist"), which is deployed. Choose a path outside of it.',
    )
    expect(existsSync(join(root(), 'dist', 'r.html'))).toBe(false)
  })

  it('neither writes nor deletes the HTML report with audit: false', async () => {
    write('.', { 'r.html': 'previous' })
    const { printed, compiled } = await build({
      options: { audit: false, report: { json: 'r.json', html: 'r.html' } },
    })

    await expect(compiled).resolves.toBeUndefined()
    expect(readText('r.html')).toBe('previous')
    expect(printed.map((p) => p.message)).toEqual([
      expect.stringMatching(
        /^\[framework-shield\] Audit skipped: .* The JSON report was not updated\. The HTML report was not updated\.$/,
      ),
    ])
  })

  // Symlinks need privileges on Windows.
  it.skipIf(process.platform === 'win32')(
    'rejects report.json and report.html that reach the same file through a symlink (POSIX only)',
    async () => {
      mkdirSync(join(root(), 'reports'))
      symlinkSync(join(root(), 'reports'), join(root(), 'reports-alias'))

      expect(
        await issues({ options: { report: { json: 'reports/fs', html: 'reports-alias/fs' } } }),
      ).toEqual([
        {
          path: 'report.html',
          message:
            'report.json and report.html are the same file "reports-alias/fs". Choose two different paths.',
        },
      ])
    },
  )

  it.skipIf(process.platform === 'win32')(
    'checks again at compiled, when a symlink appears after the setup (POSIX only)',
    async () => {
      write('.output/public', CLEAN)
      mkdirSync(join(root(), 'reports'))
      const { compiled } = await build({
        options: { report: { json: 'reports/fs', html: 'alias/fs' } },
        beforeCompiled: () => {
          symlinkSync(join(root(), 'reports'), join(root(), 'alias'))
        },
      })

      await expect(compiled).rejects.toThrow(
        '[framework-shield] Build failed: The HTML report was not written: report.json and ' +
          'report.html are the same file "alias/fs". Choose two different paths.',
      )
      expect(readReport('reports/fs').outcome.failBuild).toBe(false)
    },
  )
})
