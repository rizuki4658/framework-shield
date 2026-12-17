import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)

function resolveCliBin(): string {
  const packageJsonPath = require.resolve('@framework-shield/cli/package.json')
  const { bin } = require(packageJsonPath) as { bin: Record<string, string> }
  const binPath = bin['framework-shield']
  if (binPath === undefined) {
    throw new Error('@framework-shield/cli does not declare a framework-shield bin')
  }
  return join(dirname(packageJsonPath), binPath)
}

describe('built packages', () => {
  it('imports @framework-shield/core through its package exports', async () => {
    const core = await import('@framework-shield/core')

    expect(core).toBeTypeOf('object')
  })

  // Asserts the placeholder behavior until commands land in Phase 7.
  it('runs the framework-shield bin', async () => {
    await expect(execFileAsync(process.execPath, [resolveCliBin()])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('framework-shield:') as unknown,
    })
  })
})
