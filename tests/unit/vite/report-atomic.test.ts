import { readdirSync, readFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CLEAN, run, useTempRoot, write } from './harness.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, writeFile: vi.fn(actual.writeFile) }
})

const root = useTempRoot()

describe('writing the JSON report', () => {
  it('keeps the previous report when writing fails part way', async () => {
    const { writeFile } =
      await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(fs.writeFile).mockImplementationOnce(async (path) => {
      // A partial write, then a failure, e.g. a full disk.
      await writeFile(path, '{"schemaVersion"')
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })
    write(root(), 'dist', CLEAN)
    write(root(), 'reports', { 'r.json': 'previous' })

    const { result } = await run(root(), { report: { json: 'reports/r.json' } })

    await expect(result).rejects.toThrow(
      '[framework-shield] Build failed: The JSON report could not be written to ' +
        '"reports/r.json" (ENOSPC).',
    )
    expect(readFileSync(join(root(), 'reports', 'r.json'), 'utf8')).toBe('previous')
    expect(readdirSync(join(root(), 'reports'))).toEqual(['r.json'])
  })
})
