import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FrameworkShieldConfig, ReportOutcome } from '@framework-shield/core'
import { frameworkShield } from '@framework-shield/vite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Internal: tested directly for cases a real report cannot produce.
import {
  createDefaultRegistry,
  failureMessage,
  skipReason,
} from '../../../packages/vite/src/audit.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fs-vite-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, dir, path, '..'), { recursive: true })
    writeFileSync(join(root, dir, path), content)
  }
}

interface Build {
  readonly outDir?: string
  readonly write?: boolean
  readonly ssr?: boolean | string
}

function buildConfig(build: Build, info: (message: string) => void) {
  return {
    root,
    build: { outDir: build.outDir ?? 'dist', write: build.write ?? true, ssr: build.ssr ?? false },
    logger: { info, warn: vi.fn() },
  }
}

/**
 * Runs the plugin hooks the way Vite does: configResolved, then closeBundle.
 * Without `consumer`, the closeBundle context has no environment, like Vite 5.
 */
async function run(
  options: FrameworkShieldConfig | undefined,
  build: Build & { readonly consumer?: string | undefined; readonly environment?: Build } = {},
  error?: Error,
) {
  const info = vi.fn<(message: string) => void>()
  const plugin = frameworkShield(options)
  const configResolved = plugin.configResolved
  const closeBundle = plugin.closeBundle
  if (typeof configResolved !== 'function' || typeof closeBundle !== 'function') {
    throw new Error('expected function hooks')
  }
  await configResolved.call(undefined as never, buildConfig(build, info) as never)
  const context =
    build.consumer === undefined
      ? {}
      : {
          environment: {
            config: { ...buildConfig(build.environment ?? build, info), consumer: build.consumer },
          },
        }
  const result = closeBundle.call(context as never, error as never)
  return { info, result: Promise.resolve(result) }
}

const CLEAN = { 'index.html': '<html><body></body></html>', 'assets/a.js': 'x()' }

describe('the audit of a client build', () => {
  it.each([
    ['Vite 5', undefined],
    ['Vite 6 to 8', 'client'],
  ])('audits the output on %s and prints the summary', async (_vite, consumer) => {
    write('dist', CLEAN)
    const { info, result } = await run(undefined, { consumer })

    await expect(result).resolves.toBeUndefined()
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0]?.[0]).toBe(
      [
        'Framework Shield',
        'Audit: passed (fail on: critical)',
        'Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)',
        'Optimization: not run',
        'Result: pass',
      ].join('\n'),
    )
  })

  it('fails the build with the reasons of the report, after the summary', async () => {
    write('dist', { ...CLEAN, 'assets/a.js': '/* note */\nx()' })
    const { info, result } = await run({ failOn: 'informational' }, { consumer: 'client' })

    await expect(result).rejects.toThrow(
      '[framework-shield] Build failed: The audit found 1 finding at or above "informational".',
    )
    expect(info.mock.calls[0]?.[0]).toContain('Result: fail')
  })

  it('follows the report outcome, not the severities it sees', async () => {
    // A medium source map finding (policy forbid) passes with the default failOn critical.
    write('dist', { ...CLEAN, 'assets/a.js.map': '{"version":3,"sources":[],"mappings":""}' })

    await expect((await run({ sourceMaps: 'forbid' })).result).resolves.toBeUndefined()
    await expect((await run({ sourceMaps: 'forbid', failOn: 'medium' })).result).rejects.toThrow(
      /^\[framework-shield\] Build failed: /,
    )
  })

  it('fails the build when a required analyzer fails', async () => {
    write('dist', CLEAN)
    // Measuring an unreadable artifact fails the required budget analyzer.
    writeFileSync(join(root, 'dist', 'assets', 'b.js'), 'x')
    const { chmodSync } = await import('node:fs')
    chmodSync(join(root, 'dist', 'assets', 'b.js'), 0o000)

    const { result } = await run({ budgets: { script: { total: 1_000_000 } } })

    await expect(result).rejects.toThrow(/^\[framework-shield\] Build failed: .*required/i)
  })
})

describe('the output directory', () => {
  it('resolves build.outDir against the root', async () => {
    write('out/client', { ...CLEAN, 'assets/a.js': '/* note */\nx()' })
    write('dist', CLEAN)

    const { result } = await run({ failOn: 'informational' }, { outDir: 'out/client' })

    await expect(result).rejects.toThrow(/Build failed/)
  })

  it('accepts an absolute build.outDir', async () => {
    write('elsewhere', { ...CLEAN, 'assets/a.js': '/* note */\nx()' })

    const { result } = await run({ failOn: 'informational' }, { outDir: join(root, 'elsewhere') })

    await expect(result).rejects.toThrow(/Build failed/)
  })

  it('uses the configuration of the build environment on Vite 6 to 8', async () => {
    write('dist', CLEAN)
    write('dist/client', { ...CLEAN, 'assets/a.js': '/* note */\nx()' })

    const { result } = await run(
      { failOn: 'informational' },
      { consumer: 'client', environment: { outDir: 'dist/client' } },
    )

    await expect(result).rejects.toThrow(/Build failed/)
  })
})

describe('skipped builds', () => {
  // The output contains a finding that would fail the build if it were audited.
  const FAILING = { failOn: 'informational' } as const

  beforeEach(() => {
    write('dist', { ...CLEAN, 'assets/a.js': '/* note */\nx()' })
  })

  it.each([
    [
      'a Vite 5 SSR build (build.ssr entry)',
      { ssr: 'src/server.js' },
      'this is a server (SSR) build; only the client output is audited.',
    ],
    [
      'a Vite 5 SSR build (build.ssr true)',
      { ssr: true },
      'this is a server (SSR) build; only the client output is audited.',
    ],
    [
      'a Vite 6 to 8 server environment',
      { consumer: 'server' },
      'this is a "server" build; only the client output is audited.',
    ],
    [
      'an unknown consumer',
      { consumer: 'edge' },
      'this is a "edge" build; only the client output is audited.',
    ],
    [
      'build.write false',
      { write: false },
      'build.write is false, so no output was written to disk.',
    ],
    [
      'build.write false in an environment',
      { consumer: 'client', environment: { write: false } },
      'build.write is false, so no output was written to disk.',
    ],
  ] as const)('skips %s', async (_case, build, reason) => {
    const { info, result } = await run(FAILING, build)

    await expect(result).resolves.toBeUndefined()
    expect(info.mock.calls).toEqual([[`[framework-shield] Audit skipped: ${reason}`]])
  })

  it('uses the consumer, not build.ssr, on Vite 6 to 8', async () => {
    const { result } = await run(FAILING, { consumer: 'client', ssr: 'src/server.js' })

    await expect(result).rejects.toThrow(/Build failed/)
  })

  it('skips audit: false', async () => {
    const { info, result } = await run({ ...FAILING, audit: false })

    await expect(result).resolves.toBeUndefined()
    expect(info.mock.calls).toEqual([
      ['[framework-shield] Audit skipped: audit is disabled in the Framework Shield options.'],
    ])
  })

  it('keeps the build error: it neither audits nor throws', async () => {
    const { info, result } = await run(FAILING, { consumer: 'client' }, new Error('syntax'))

    await expect(result).resolves.toBeUndefined()
    expect(info.mock.calls).toEqual([
      [
        '[framework-shield] Audit skipped: the build failed, so its output is not audited and ' +
          'the build error is kept.',
      ],
    ])
  })

  it('does not read a missing output directory when it skips', async () => {
    rmSync(join(root, 'dist'), { recursive: true })

    await expect((await run(undefined, { write: false })).result).resolves.toBeUndefined()
    await expect((await run(undefined)).result).rejects.toThrow(/not found/)
  })
})

describe('skipReason', () => {
  const base = { error: undefined, consumer: undefined, ssr: false, write: true, audit: true }

  it('checks the build error first, then the target, then write, then audit', () => {
    expect(
      skipReason({
        ...base,
        error: new Error('x'),
        consumer: 'server',
        write: false,
        audit: false,
      }),
    ).toMatch(/build failed/)
    expect(skipReason({ ...base, consumer: 'server', write: false, audit: false })).toMatch(
      /"server" build/,
    )
    expect(skipReason({ ...base, write: false, audit: false })).toMatch(/build\.write/)
    expect(skipReason({ ...base, audit: false })).toMatch(/audit is disabled/)
    expect(skipReason(base)).toBeUndefined()
  })
})

describe('failureMessage', () => {
  it('joins the reasons of the outcome', () => {
    const outcome = {
      failBuild: true,
      reasons: [
        { code: 'audit-failed', message: 'A.', findingCount: 1 },
        { code: 'audit-incomplete', message: 'B.', analyzerIds: ['x'] },
      ],
    } as unknown as ReportOutcome

    expect(failureMessage(outcome)).toBe('[framework-shield] Build failed: A. B.')
  })

  it('has a fallback when the outcome lists no reason', () => {
    expect(failureMessage({ failBuild: true, reasons: [] })).toBe(
      '[framework-shield] Build failed: the Framework Shield report requires the build to fail.',
    )
  })
})

describe('createDefaultRegistry', () => {
  it('registers the five analyzers with their default required', () => {
    expect(createDefaultRegistry().analyzers.map((a) => [a.id, a.required])).toEqual([
      ['framework-fingerprint', false],
      ['source-maps', true],
      ['development-artifacts', true],
      ['budgets', true],
      ['metadata', false],
    ])
  })
})
