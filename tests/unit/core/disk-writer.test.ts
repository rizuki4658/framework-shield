import { promises as fsPromises } from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import {
  createBuildContext,
  createDiskWriter,
  resolveConfig,
  runOptimization,
} from '@framework-shield/core'
import type { Optimizer } from '@framework-shield/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Windows has no POSIX file modes (chmod only sets the read-only flag), and
// creating symbolic links needs extra privileges there.
const WINDOWS = process.platform === 'win32'
// Root writes to read-only directories, so chmod cannot make a write fail.
const IS_ROOT = process.getuid?.() === 0

let base: string
let root: string
let outside: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'framework-shield-writer-'))
  root = join(base, 'dist')
  outside = join(base, 'outside')
  await mkdir(join(root, 'assets'), { recursive: true })
  await mkdir(outside)
  await writeFile(join(root, 'assets', 'a.js'), 'a = 1')
  await writeFile(join(root, 'index.html'), '<p>hi</p>')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(base, { recursive: true, force: true })
})

/** Every file under `directory` with its content, including dot files. */
async function snapshot(directory: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
      } else {
        files[relative(directory, path).split(sep).join('/')] = await readFile(path, 'utf8')
      }
    }
  }
  await walk(directory)
  return files
}

const stripSpaces: Optimizer = {
  id: 'strip-spaces',
  safety: 'safe',
  artifactKinds: ['script', 'html'],
  optimize: ({ content }) => Promise.resolve(content.replace(/ /g, '')),
}

describe('createDiskWriter', () => {
  it('replaces the content of an artifact and leaves no temporary file', async () => {
    const writer = createDiskWriter(await createBuildContext({ rootDir: root }))

    await writer.write('assets/a.js', 'a=1')

    expect(await snapshot(root)).toEqual({
      'assets/a.js': 'a=1',
      'index.html': '<p>hi</p>',
    })
  })

  it.skipIf(WINDOWS)('keeps the file mode (POSIX only)', async () => {
    await chmod(join(root, 'assets', 'a.js'), 0o640)
    const writer = createDiskWriter(await createBuildContext({ rootDir: root }))

    await writer.write('assets/a.js', 'a=1')

    expect((await stat(join(root, 'assets', 'a.js'))).mode & 0o777).toBe(0o640)
  })

  describe('path validation', () => {
    it.each([
      ['a path that is not an artifact', 'assets/new.js'],
      ['a path traversal', '../outside/x.js'],
      ['a traversal through an artifact directory', 'assets/../../outside/x.js'],
      ['an absolute path', '/etc/hosts'],
      ['a Windows separator', 'assets\\a.js'],
      ['an empty path', ''],
    ])('rejects %s', async (_case, path) => {
      const writer = createDiskWriter(await createBuildContext({ rootDir: root }))

      await expect(writer.write(path, 'x')).rejects.toThrow('it is not an artifact of this build')
      expect(await snapshot(base)).toEqual({
        'dist/assets/a.js': 'a = 1',
        'dist/index.html': '<p>hi</p>',
      })
    })

    it.skipIf(WINDOWS)(
      'rejects a file replaced by a symbolic link after the scan (POSIX only)',
      async () => {
        const writer = createDiskWriter(await createBuildContext({ rootDir: root }))
        await writeFile(join(outside, 'target.js'), 'outside')
        await rm(join(root, 'assets', 'a.js'))
        await symlink(join(outside, 'target.js'), join(root, 'assets', 'a.js'))

        await expect(writer.write('assets/a.js', 'x')).rejects.toThrow(
          'it is no longer a regular file',
        )
        expect(await readFile(join(outside, 'target.js'), 'utf8')).toBe('outside')
      },
    )

    it.skipIf(WINDOWS)(
      'rejects a directory replaced by a symbolic link that escapes the output (POSIX only)',
      async () => {
        const writer = createDiskWriter(await createBuildContext({ rootDir: root }))
        await writeFile(join(outside, 'a.js'), 'outside')
        await rm(join(root, 'assets'), { recursive: true })
        await symlink(outside, join(root, 'assets'))

        await expect(writer.write('assets/a.js', 'x')).rejects.toThrow(
          'its directory resolves outside the build output',
        )
        expect(await snapshot(outside)).toEqual({ 'a.js': 'outside' })
      },
    )

    it.skipIf(WINDOWS)(
      'accepts a build output directory that is itself a symbolic link (POSIX only)',
      async () => {
        const link = join(base, 'dist-link')
        await symlink(root, link)
        const writer = createDiskWriter(await createBuildContext({ rootDir: link }))

        await writer.write('assets/a.js', 'a=1')

        expect(await readFile(join(root, 'assets', 'a.js'), 'utf8')).toBe('a=1')
      },
    )
  })

  describe('failures', () => {
    it('keeps the original file and removes the temporary file when the rename fails', async () => {
      const writer = createDiskWriter(await createBuildContext({ rootDir: root }))
      vi.spyOn(fsPromises, 'rename').mockRejectedValueOnce(new Error('EXDEV'))

      await expect(writer.write('assets/a.js', 'a=1')).rejects.toThrow('EXDEV')
      expect(await snapshot(root)).toEqual({
        'assets/a.js': 'a = 1',
        'index.html': '<p>hi</p>',
      })
    })

    it('never removes a temporary file it did not create', async () => {
      const writer = createDiskWriter(await createBuildContext({ rootDir: root }))
      const exists = Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
      vi.spyOn(fsPromises, 'open').mockRejectedValueOnce(exists)
      const unlink = vi.spyOn(fsPromises, 'unlink')

      await expect(writer.write('assets/a.js', 'a=1')).rejects.toThrow('EEXIST')
      expect(unlink).not.toHaveBeenCalled()
    })

    it.skipIf(WINDOWS || IS_ROOT)(
      'fails without changes when the directory is not writable (POSIX only, skipped as root)',
      async () => {
        const writer = createDiskWriter(await createBuildContext({ rootDir: root }))
        await chmod(join(root, 'assets'), 0o555)
        try {
          await expect(writer.write('assets/a.js', 'a=1')).rejects.toThrow()
        } finally {
          await chmod(join(root, 'assets'), 0o755)
        }
        expect(await snapshot(root)).toEqual({
          'assets/a.js': 'a = 1',
          'index.html': '<p>hi</p>',
        })
      },
    )
  })
})

describe('runOptimization with the disk writer', () => {
  async function optimize(enabled: boolean) {
    const build = await createBuildContext({ rootDir: root })
    return runOptimization({
      optimizers: [stripSpaces],
      build,
      config: resolveConfig({ optimize: enabled }),
      writer: createDiskWriter(build),
    })
  }

  it('has no side effects on the file system in dry-run mode', async () => {
    const before = await snapshot(base)
    const open = vi.spyOn(fsPromises, 'open')

    const result = await optimize(false)

    expect(result.files.map((file) => file.path)).toEqual(['assets/a.js'])
    expect(open).not.toHaveBeenCalled()
    expect(await snapshot(base)).toEqual(before)
  })

  it('applies the plan, after which a new build context sees the optimized output', async () => {
    const result = await optimize(true)

    expect(result.status).toBe('completed')
    const rebuilt = await createBuildContext({ rootDir: root })
    await expect(rebuilt.readText('assets/a.js')).resolves.toBe('a=1')
    expect(rebuilt.getArtifact('assets/a.js')?.size).toBe(3)
  })

  it.skipIf(WINDOWS || IS_ROOT)(
    'reports a partially applied plan when a write fails (POSIX only, skipped as root)',
    async () => {
      await writeFile(join(root, 'b.js'), 'b = 2')
      await writeFile(join(root, 'c.js'), 'c = 3')
      const build = await createBuildContext({ rootDir: root })
      await chmod(root, 0o555)
      let result
      try {
        result = await runOptimization({
          optimizers: [stripSpaces],
          build,
          config: resolveConfig({ optimize: true }),
          writer: createDiskWriter(build),
        })
      } finally {
        await chmod(root, 0o755)
      }

      expect(result.status).toBe('error')
      expect(result.files.map((file) => [file.path, file.write])).toEqual([
        ['assets/a.js', 'written'],
        ['b.js', 'failed'],
        ['c.js', 'not-written'],
      ])
      expect(await snapshot(root)).toEqual({
        'assets/a.js': 'a=1',
        'b.js': 'b = 2',
        'c.js': 'c = 3',
        'index.html': '<p>hi</p>',
      })
    },
  )
})
