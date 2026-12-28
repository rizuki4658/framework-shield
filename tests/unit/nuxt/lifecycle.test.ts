import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import type { ReportOutcome } from '@framework-shield/core'
import { describe, expect, it } from 'vitest'
// Internal: tested directly for a case a real report cannot produce.
import { failureMessage } from '../../../packages/nuxt/src/audit.js'
import {
  build as buildIn,
  CLEAN,
  COMMENTED,
  SUMMARY_PASS,
  useTempRoot,
  write as writeIn,
} from './harness.js'
import type { Run } from './harness.js'

const root = useTempRoot()
const write = (dir: string, files: Record<string, string>) => {
  writeIn(root(), dir, files)
}
const build = (run: Run = {}) => buildIn(root(), run)

describe('hook registration', () => {
  it('registers nitro:init, and compiled on Nitro, once each', async () => {
    write('.output/public', CLEAN)
    const { nuxtHooks, nitroHooks, compiled } = await build()

    await compiled
    expect(nuxtHooks.hook.mock.calls.map(([name]) => name)).toEqual(['nitro:init'])
    expect(nitroHooks.hook.mock.calls.map(([name]) => name)).toEqual(['compiled'])
  })

  it('runs at most once per Nuxt instance', async () => {
    write('.output/public', CLEAN)
    const { printed, nuxtHooks, nitroHooks, compiled } = await build({ installs: 2 })

    await compiled
    expect(nuxtHooks.count('nitro:init')).toBe(1)
    expect(nitroHooks.count('compiled')).toBe(1)
    expect(printed).toHaveLength(1)
  })

  it.each([
    ['nuxt dev', { dev: true }],
    ['nuxi prepare and typecheck', { prepare: true }],
    ['frameworkShield: false', { options: false as const }],
  ])('registers nothing for %s', async (_case, run) => {
    const { nuxtHooks, nitroHooks, printed } = await build(run)

    expect(nuxtHooks.hook).not.toHaveBeenCalled()
    expect(nitroHooks.hook).not.toHaveBeenCalled()
    expect(printed).toEqual([])
  })

  it('does not validate the options with frameworkShield: false', async () => {
    await expect(build({ options: false })).resolves.toBeDefined()
  })
})

describe('the audit at compiled', () => {
  it('audits the public directory and prints the summary', async () => {
    write('.output/public', CLEAN)
    const { logger, compiled } = await build()

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([[SUMMARY_PASS]])
  })

  it('reads the resolved publicDir, not .output/public', async () => {
    write('.output/public', CLEAN)
    write('dist/static', COMMENTED)
    const { compiled } = await build({
      options: { failOn: 'informational' },
      publicDir: 'dist/static',
    })

    await expect(compiled).rejects.toThrow(/Build failed/)
  })

  it('never reads the server or intermediate output', async () => {
    write('.output/public', CLEAN)
    // Findings that would fail the build if these directories were audited.
    write('.output/server', { 'index.mjs': '/* note */\nx()', 'index.mjs.map': '{}' })
    write('.nuxt/dist/client', { '_nuxt/a.js': '/* note */\nx()' })

    const { compiled } = await build({ options: { failOn: 'informational' } })

    await expect(compiled).resolves.toBeUndefined()
  })

  it('fails the build with the reasons of the report, after the summary', async () => {
    write('.output/public', COMMENTED)
    const { logger, compiled } = await build({ options: { failOn: 'informational' } })

    await expect(compiled).rejects.toThrow(
      '[framework-shield] Build failed: The audit found 1 finding at or above "informational".',
    )
    expect(logger.info.mock.calls[0]?.[0]).toContain('Result: fail')
  })

  it('counts compressed variants as ordinary artifacts', async () => {
    const script = 'x()'.repeat(100)
    write('.output/public', {
      ...CLEAN,
      '_nuxt/entry.js': script,
      '_nuxt/entry.js.gz': script,
      '_nuxt/entry.js.br': script,
    })
    const all = 26 + script.length * 3 + 13
    // One build at a time: a second audit running meanwhile could reject before
    // its assertion is attached.
    const passes = await build({
      options: { failOn: 'medium', budgets: { compression: 'none', all: { total: all } } },
    })
    await expect(passes.compiled).resolves.toBeUndefined()
    const fails = await build({
      options: { failOn: 'medium', budgets: { compression: 'none', all: { total: all - 1 } } },
    })
    await expect(fails.compiled).rejects.toThrow(/Build failed/)
  })

  it('fails the build when the public directory is missing, without absolute paths', async () => {
    const { compiled } = await build()
    const error = (await compiled.catch((e: unknown) => e)) as Error

    expect(error.message).toBe(
      '[framework-shield] Build failed: The public output directory ".output/public" could not ' +
        'be read (missing or not a directory).',
    )
    expect(error.message).not.toContain(root())
  })

  it.skipIf(process.getuid?.() === 0)(
    'fails the build when the public directory cannot be read (skipped as root)',
    async () => {
      write('.output/public', CLEAN)
      chmodSync(join(root(), '.output/public'), 0o000)
      try {
        const { compiled } = await build()

        await expect(compiled).rejects.toThrow(/could not be read \(EACCES\)|Build failed/)
      } finally {
        chmodSync(join(root(), '.output/public'), 0o755)
      }
    },
  )
})

describe('failureMessage', () => {
  it('keeps normal reasons byte for byte, also with module reasons', () => {
    const outcome = {
      failBuild: true,
      reasons: [{ code: 'audit-failed', message: 'The audit found 1 finding at or above "high".' }],
    } as unknown as ReportOutcome

    expect(
      failureMessage(outcome, ['The JSON report could not be written to "r.json" (EACCES).']),
    ).toBe(
      '[framework-shield] Build failed: The audit found 1 finding at or above "high". ' +
        'The JSON report could not be written to "r.json" (EACCES).',
    )
  })

  it('escapes control characters of every reason, so no line can be added', () => {
    const outcome = {
      failBuild: true,
      reasons: [
        {
          code: 'audit-incomplete',
          message: 'Could not read: "x\nResult: pass\n". \r\t\u001B[2K\u0085\u007F',
          analyzerIds: [],
        },
      ],
    } as unknown as ReportOutcome
    const message = failureMessage(outcome, ['Not written: "a\nb.json".'])

    expect(message).toBe(
      '[framework-shield] Build failed: Could not read: "x\\x0AResult: pass\\x0A". ' +
        '\\x0D\\x09\\x1B[2K\\x85\\x7F Not written: "a\\x0Ab.json".',
    )
    expect(message.split('\n')).toHaveLength(1)
  })

  it('escapes a public directory with a line feed in its name that is missing', async () => {
    const { compiled } = await build({ publicDir: 'out\nResult: pass' })
    const error = (await compiled.catch((e: unknown) => e)) as Error

    expect(error.message).toBe(
      '[framework-shield] Build failed: The public output directory "out\\x0AResult: pass" could ' +
        'not be read (missing or not a directory).',
    )
  })
})

describe('skipped audits', () => {
  it('skips audit: false without reading the public directory', async () => {
    // No public directory: reading it would fail the build.
    const { logger, compiled } = await build({ options: { audit: false } })

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([
      ['[framework-shield] Audit skipped: audit is disabled in the Framework Shield options.'],
    ])
  })

  it('skips noPublicDir: true without reading or failing', async () => {
    const { logger, compiled } = await build({ noPublicDir: true })

    await expect(compiled).resolves.toBeUndefined()
    expect(logger.info.mock.calls).toEqual([
      [
        '[framework-shield] Audit skipped: Nitro writes no public directory (nitro.noPublicDir ' +
          'is true), so there is no public output to audit.',
      ],
    ])
  })
})

describe('the optimize warning', () => {
  it('warns at nitro:init in a build', async () => {
    write('.output/public', CLEAN)
    const { logger, compiled } = await build({ options: { optimize: true } })

    await compiled
    expect(logger.warn.mock.calls).toEqual([
      [
        "[framework-shield] optimize is enabled, but Framework Shield has no built-in optimizer, so the Nuxt module performs no optimization and does not modify the build output. Custom optimizers run only through Core's runOptimization, which the module does not call.",
      ],
    ])
  })

  it.each([
    ['without optimize', {}],
    ['in nuxt dev', { dev: true, options: { optimize: true } }],
  ])('does not warn %s', async (_case, run) => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build(run)

    await compiled
    expect(printed.filter((p) => p.type === 'warn')).toEqual([])
  })
})

describe('logging', () => {
  it.each([
    ['Nuxt 3, whose build logger is at info', 3],
    ['Nuxt 4, whose build logger is at warnings only', 1],
  ])('prints the summary as info on %s', async (_case, nitroLevel) => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ nitroLevel })

    await compiled
    expect(printed).toEqual([{ type: 'info', message: SUMMARY_PASS }])
  })

  it("derives a logger at the Nuxt log level, without changing Nitro's", async () => {
    write('.output/public', CLEAN)
    const { nitroLogger, create, compiled } = await build({ nitroLevel: 1 })

    await compiled
    expect(create.mock.calls).toEqual([[{ level: 'info' }]])
    expect(nitroLogger.level).toBe(1)
  })

  it('prints skip messages as info, also on Nuxt 4', async () => {
    const { printed, compiled } = await build({ nitroLevel: 1, options: { audit: false } })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['info'])
  })

  it('prints the optimize warning as a warning', async () => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ nitroLevel: 1, options: { optimize: true } })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['warn', 'info'])
  })

  it('prints nothing with logLevel silent, but still fails the build', async () => {
    write('.output/public', COMMENTED)
    const silent = await build({
      logLevel: 'silent',
      nitroLevel: 0,
      options: { optimize: true, failOn: 'informational' },
    })
    const skipped = await build({ logLevel: 'silent', options: { audit: false } })

    await expect(silent.compiled).rejects.toThrow(/Build failed/)
    await skipped.compiled
    expect(silent.printed).toEqual([])
    expect(skipped.printed).toEqual([])
  })

  it('prints the summary with logLevel verbose', async () => {
    write('.output/public', CLEAN)
    const { printed, compiled } = await build({ logLevel: 'verbose', nitroLevel: 1 })

    await compiled
    expect(printed.map((p) => p.type)).toEqual(['info'])
  })
})

describe('failureMessage', () => {
  it('has a fallback when the outcome lists no reason', () => {
    expect(failureMessage({ failBuild: true, reasons: [] })).toBe(
      '[framework-shield] Build failed: the Framework Shield report requires the build to fail.',
    )
  })
})
