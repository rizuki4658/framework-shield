import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path, { join, relative } from 'node:path'
import { isPathInside, isSamePath, ReportWriteError, writeReportFile } from '@framework-shield/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Internal: the lexical check, tested with Windows path semantics too.
import { isInsideLexically } from '../../../packages/core/src/report/report-file.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename), writeFile: vi.fn(actual.writeFile) }
})

let root = ''

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-report-file-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const isRoot = process.getuid?.() === 0
const posixOnly = process.platform === 'win32'

// Symlinks need privileges on Windows: the symlink cases run on POSIX only.
describe('isSamePath', () => {
  it.each([
    ['/a/r.json', '/a/r.json', true],
    ['/a/r.json', '/a/./b/../r.json', true],
    ['/a/r.json', '/a/r.html', false],
    ['/a/r.json', '/a/r.json/x', false],
    ['/a/reports/r', '/a/reports-alias/r', false],
  ])('%s and %s: %s', (a, b, same) => {
    expect(isSamePath(a, b)).toBe(same)
  })

  it.skipIf(posixOnly)(
    'is the same file through a symlinked parent, before the file exists (POSIX only)',
    () => {
      mkdirSync(join(root, 'reports'))
      symlinkSync(join(root, 'reports'), join(root, 'reports-alias'))

      expect(isSamePath(join(root, 'reports/fs.json'), join(root, 'reports-alias/fs.json'))).toBe(
        true,
      )
      expect(
        isSamePath(join(root, 'reports/new/fs.json'), join(root, 'reports-alias/new/fs.json')),
      ).toBe(true)
      expect(isSamePath(join(root, 'reports/fs.json'), join(root, 'reports-alias/fs.html'))).toBe(
        false,
      )
    },
  )

  it.skipIf(posixOnly)('is the same file through a symlink to the file (POSIX only)', () => {
    writeFileSync(join(root, 'r.json'), '{}')
    symlinkSync(join(root, 'r.json'), join(root, 'link.json'))

    expect(isSamePath(join(root, 'r.json'), join(root, 'link.json'))).toBe(true)
  })
})

describe('isPathInside', () => {
  it.each([
    ['/a/dist', '/a/dist', true],
    ['/a/dist', '/a/dist/r.json', true],
    ['/a/dist', '/a/dist/x/y/r.json', true],
    ['/a/dist', '/a/dist/../dist/r.json', true],
    ['/a/dist/', '/a/dist/r.json', true],
    ['/a/dist', '/a/dist-report/r.json', false],
    ['/a/dist', '/a/distr.json', false],
    ['/a/dist', '/a/..dist/r.json', false],
    ['/a/dist', '/a/dist/../r.json', false],
    ['/a/dist', '/a', false],
    ['/a/dist', '/b/dist/r.json', false],
  ])('POSIX: %s contains %s → %s', (dir, target, inside) => {
    expect(isInsideLexically(path.posix, dir, target)).toBe(inside)
  })

  it.each([
    ['C:\\a\\dist', 'C:\\a\\dist\\r.json', true],
    ['C:\\a\\dist', 'c:\\A\\DIST\\r.json', true],
    ['C:\\a\\dist', 'C:\\a\\dist-report\\r.json', false],
    ['C:\\a\\dist', 'D:\\a\\dist\\r.json', false],
    ['C:\\a\\dist', 'C:\\a\\dist\\..\\r.json', false],
  ])('Windows: %s contains %s → %s', (dir, target, inside) => {
    expect(isInsideLexically(path.win32, dir, target)).toBe(inside)
  })

  it('resolves relative paths against the working directory', () => {
    const cwd = process.cwd()

    expect(isPathInside('dist', join(cwd, 'dist', 'r.json'))).toBe(true)
    expect(isPathInside(join(cwd, 'dist'), 'dist/r.json')).toBe(true)
    expect(isPathInside('dist', 'dist-report/r.json')).toBe(false)
  })

  it.skipIf(posixOnly)('counts a path through a symlink into the directory (POSIX only)', () => {
    mkdirSync(join(root, 'dist'))
    symlinkSync(join(root, 'dist'), join(root, 'link'))

    expect(isPathInside(join(root, 'dist'), join(root, 'link', 'r.json'))).toBe(true)
    expect(isPathInside(join(root, 'dist'), join(root, 'link', 'new', 'dir', 'r.json'))).toBe(true)
  })

  it.skipIf(posixOnly)('resolves a symlinked directory too (POSIX only)', () => {
    mkdirSync(join(root, 'real'))
    symlinkSync(join(root, 'real'), join(root, 'dist'))

    expect(isPathInside(join(root, 'dist'), join(root, 'real', 'r.json'))).toBe(true)
  })

  it.skipIf(posixOnly)('does not count a symlink that points elsewhere (POSIX only)', () => {
    mkdirSync(join(root, 'dist'))
    mkdirSync(join(root, 'reports'))
    symlinkSync(join(root, 'reports'), join(root, 'out'))

    expect(isPathInside(join(root, 'dist'), join(root, 'out', 'r.json'))).toBe(false)
  })
})

describe('writeReportFile', () => {
  it('writes the content and creates the parent directories', async () => {
    await writeReportFile(join(root, 'a', 'b', 'r.json'), '{"a":1}\n')

    expect(readFileSync(join(root, 'a', 'b', 'r.json'), 'utf8')).toBe('{"a":1}\n')
    expect(readdirSync(join(root, 'a', 'b'))).toEqual(['r.json'])
  })

  it('replaces an existing file', async () => {
    writeFileSync(join(root, 'r.json'), 'old')

    await writeReportFile(join(root, 'r.json'), 'new')

    expect(readFileSync(join(root, 'r.json'), 'utf8')).toBe('new')
    expect(readdirSync(root)).toEqual(['r.json'])
  })

  it('accepts a relative path', async () => {
    const file = relative(process.cwd(), join(root, 'r.json'))

    await writeReportFile(file, 'x')

    expect(readFileSync(join(root, 'r.json'), 'utf8')).toBe('x')
  })

  it('keeps the previous file and removes the temporary file when renaming fails', async () => {
    writeFileSync(join(root, 'r.json'), 'previous')
    vi.mocked(fs.rename).mockRejectedValueOnce(
      Object.assign(new Error(`EXDEV: cross-device link, rename '${root}/x'`), { code: 'EXDEV' }),
    )

    const error = await writeReportFile(join(root, 'r.json'), 'new').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ReportWriteError)
    expect((error as ReportWriteError).code).toBe('EXDEV')
    expect(readFileSync(join(root, 'r.json'), 'utf8')).toBe('previous')
    expect(readdirSync(root)).toEqual(['r.json'])
  })

  it('removes the temporary file when writing fails part way', async () => {
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(fs.writeFile).mockImplementationOnce(async (file) => {
      await actual.writeFile(file, '{"partial"')
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })

    const error = await writeReportFile(join(root, 'r.json'), 'x').catch((e: unknown) => e)

    expect((error as ReportWriteError).code).toBe('ENOSPC')
    expect(readdirSync(root)).toEqual([])
  })

  it('fails when a parent is a file', async () => {
    writeFileSync(join(root, 'blocker'), 'a file')

    const error = await writeReportFile(join(root, 'blocker', 'r.json'), 'x').catch(
      (e: unknown) => e,
    )

    expect(error).toBeInstanceOf(ReportWriteError)
    expect((error as ReportWriteError).code).toMatch(/^E[A-Z]+$/)
  })

  it('fails when the destination is a directory, and cleans up', async () => {
    mkdirSync(join(root, 'r.json'))

    const error = await writeReportFile(join(root, 'r.json'), 'x').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ReportWriteError)
    expect(readdirSync(root)).toEqual(['r.json'])
  })

  it.skipIf(isRoot || posixOnly)(
    'fails without permission to write (skipped as root, POSIX only)',
    async () => {
      mkdirSync(join(root, 'locked'))
      chmodSync(join(root, 'locked'), 0o500)
      try {
        const error = await writeReportFile(join(root, 'locked', 'r.json'), 'x').catch(
          (e: unknown) => e,
        )

        expect((error as ReportWriteError).code).toBe('EACCES')
      } finally {
        chmodSync(join(root, 'locked'), 0o700)
      }
    },
  )

  it('never shows a path in the error', async () => {
    writeFileSync(join(root, 'blocker'), 'a file')

    const error = (await writeReportFile(join(root, 'blocker', 'r.json'), 'x').catch(
      (e: unknown) => e,
    )) as ReportWriteError

    expect(error.message).toMatch(/^The report file could not be written \(E[A-Z]+\)\.$/)
    expect(error.cause).toBeUndefined()
    expect(`${error.message}\n${String(error.stack)}`).not.toContain(root)
    expect(error.message).not.toContain('blocker')
  })
})
