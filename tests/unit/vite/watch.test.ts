import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLEAN, run, simulate, useTempRoot, write } from './harness.js'

const root = useTempRoot()
const COMMENTED = { ...CLEAN, 'assets/a.js': '/* note */\nx()' }
const FAILING = { failOn: 'informational', report: { json: 'r.json' } } as const

function failBuild(): boolean {
  return (
    JSON.parse(readFileSync(join(root(), 'r.json'), 'utf8')) as { outcome: { failBuild: boolean } }
  ).outcome.failBuild
}

describe('watch mode', () => {
  it('prints an audit failure as an error instead of throwing, after writing the report', async () => {
    write(root(), 'dist', COMMENTED)
    const { info, error, result } = await run(root(), FAILING, { watchMode: true })

    await expect(result).resolves.toBeUndefined()
    expect(error.mock.calls).toEqual([
      ['[framework-shield] Build failed: The audit found 1 finding at or above "informational".'],
    ])
    expect(failBuild()).toBe(true)
    const written = info.mock.calls.findIndex(
      ([m]) => m === '[framework-shield] Report written to r.json',
    )
    expect(info.mock.invocationCallOrder[written]).toBeLessThan(
      error.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('prints a report-writing failure as an error too', async () => {
    write(root(), 'dist', CLEAN)
    write(root(), '.', { blocker: 'a file' })
    const { error, result } = await run(
      root(),
      { report: { json: 'blocker/r.json' } },
      { watchMode: true },
    )

    await expect(result).resolves.toBeUndefined()
    expect(error.mock.calls[0]?.[0]).toMatch(/could not be written to "blocker\/r\.json"/)
  })

  it('audits every rebuild and replaces the report', async () => {
    const vite = simulate(root(), FAILING)
    await vite.configResolved()

    write(root(), 'dist', CLEAN)
    await vite.closeBundle({ watchMode: true })
    expect(failBuild()).toBe(false)

    write(root(), 'dist', COMMENTED)
    await vite.closeBundle({ watchMode: true })
    expect(failBuild()).toBe(true)

    write(root(), 'dist', CLEAN)
    await vite.closeBundle({ watchMode: true })
    expect(failBuild()).toBe(false)
    expect(vite.error).toHaveBeenCalledTimes(1)
  })

  it('still throws outside of watch mode', async () => {
    write(root(), 'dist', COMMENTED)
    const { error, result } = await run(root(), FAILING, { watchMode: false })

    await expect(result).rejects.toThrow(/Build failed/)
    expect(error).not.toHaveBeenCalled()
  })
})
