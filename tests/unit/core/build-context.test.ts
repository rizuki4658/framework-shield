import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { ARTIFACT_KINDS, createBuildContext } from '@framework-shield/core'
import type { ArtifactKind, BuildArtifact } from '@framework-shield/core'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'

const temporaryDirectories: string[] = []

/** Creates a build output directory with the given files (POSIX paths to contents). */
async function createOutput(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'framework-shield-build-'))
  temporaryDirectories.push(root)
  for (const [path, contents] of Object.entries(files)) {
    const absolutePath = join(root, ...path.split('/'))
    await mkdir(dirname(absolutePath), { recursive: true })
    await writeFile(absolutePath, contents)
  }
  return root
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  )
})

const symlinksSupported = process.platform !== 'win32'

describe('createBuildContext', () => {
  it('lists every file with a POSIX path relative to the root, sorted by path', async () => {
    const root = await createOutput({
      'index.html': '<!doctype html>',
      'assets/index-a1b2.js': 'console.log(1)',
      'assets/index-a1b2.css': 'a{}',
      'assets/nested/deep/chunk.js': '',
      '.env': 'SECRET=1',
    })

    const context = await createBuildContext({ rootDir: root })

    expect(context.artifacts.map((artifact) => artifact.path)).toEqual([
      '.env',
      'assets/index-a1b2.css',
      'assets/index-a1b2.js',
      'assets/nested/deep/chunk.js',
      'index.html',
    ])
  })

  it('records sizes in bytes and build metadata', async () => {
    const root = await createOutput({ 'a.js': 'abc', 'b.css': 'émoji 😀' })

    const context = await createBuildContext({ rootDir: root })

    expect(context.getArtifact('b.css')?.size).toBe(Buffer.byteLength('émoji 😀'))
    expect(context.metadata).toEqual({
      rootDir: root,
      artifactCount: 2,
      totalSize: 3 + Buffer.byteLength('émoji 😀'),
    })
  })

  it('resolves a relative rootDir against the working directory', async () => {
    const root = await createOutput({ 'a.js': '' })

    const context = await createBuildContext({ rootDir: relative(process.cwd(), root) })

    expect(context.metadata.rootDir).toBe(root)
  })

  it('accepts an empty output directory', async () => {
    const context = await createBuildContext({ rootDir: await createOutput({}) })

    expect(context.artifacts).toEqual([])
    expect(context.metadata.totalSize).toBe(0)
    expect(context.diagnostics).toEqual([])
  })

  it.each<[string, ArtifactKind]>([
    ['app.js', 'script'],
    ['app.mjs', 'script'],
    ['app.cjs', 'script'],
    ['APP.JS', 'script'],
    ['style.css', 'style'],
    ['index.html', 'html'],
    ['legacy.htm', 'html'],
    ['app.js.map', 'sourcemap'],
    ['logo.svg', 'asset'],
    ['photo.webp', 'asset'],
    ['font.woff2', 'asset'],
    ['module.wasm', 'asset'],
    ['manifest.json', 'other'],
    ['robots.txt', 'other'],
    ['LICENSE', 'other'],
  ])('classifies %s as %s', async (path, kind) => {
    const context = await createBuildContext({ rootDir: await createOutput({ [path]: '' }) })

    expect(context.getArtifact(path)?.kind).toBe(kind)
  })

  it('exposes every artifact kind', () => {
    expect(ARTIFACT_KINDS).toEqual(['script', 'style', 'html', 'sourcemap', 'asset', 'other'])
  })
})

describe('reading artifacts', () => {
  it('reads text and bytes', async () => {
    const root = await createOutput({ 'assets/app.js': 'const é = 1' })
    const context = await createBuildContext({ rootDir: root })

    await expect(context.readText('assets/app.js')).resolves.toBe('const é = 1')
    expect(Buffer.from(await context.readBytes('assets/app.js'))).toEqual(
      Buffer.from('const é = 1'),
    )
  })

  it.each([
    ['an unknown path', 'missing.js'],
    ['a parent directory traversal', '../outside.js'],
    ['an absolute path', '/etc/hosts'],
    ['a directory', 'assets'],
    ['a Windows-style path', 'assets\\app.js'],
  ])('rejects %s', async (_case, path) => {
    const root = await createOutput({ 'assets/app.js': '' })
    const context = await createBuildContext({ rootDir: root })

    await expect(context.readText(path)).rejects.toThrow('Unknown artifact')
    await expect(context.readBytes(path)).rejects.toThrow('Unknown artifact')
  })

  it('does not read files outside the root even if they exist', async () => {
    const parent = await createOutput({ 'secret.txt': 'top secret', 'dist/app.js': '' })
    const context = await createBuildContext({ rootDir: join(parent, 'dist') })

    await expect(context.readText('../secret.txt')).rejects.toThrow('Unknown artifact')
  })

  it('returns undefined from getArtifact for unknown paths', async () => {
    const context = await createBuildContext({ rootDir: await createOutput({ 'a.js': '' }) })

    expect(context.getArtifact('b.js')).toBeUndefined()
  })
})

describe.skipIf(!symlinksSupported)('symbolic links', () => {
  it('skips symbolic links to files with a warning', async () => {
    const parent = await createOutput({ 'secret.txt': 'top secret', 'dist/app.js': '' })
    const root = join(parent, 'dist')
    await symlink(join(parent, 'secret.txt'), join(root, 'leak.txt'))

    const context = await createBuildContext({ rootDir: root })

    expect(context.artifacts.map((artifact) => artifact.path)).toEqual(['app.js'])
    expect(context.diagnostics).toEqual([
      {
        level: 'warning',
        code: 'symlink-skipped',
        message: 'Skipped symbolic link "leak.txt". Symbolic links are not followed.',
        file: 'leak.txt',
      },
    ])
    await expect(context.readText('leak.txt')).rejects.toThrow('Unknown artifact')
  })

  it('does not follow directory links, including cycles', async () => {
    const root = await createOutput({ 'assets/app.js': '' })
    await symlink(root, join(root, 'assets', 'loop'))

    const context = await createBuildContext({ rootDir: root })

    expect(context.artifacts.map((artifact) => artifact.path)).toEqual(['assets/app.js'])
    expect(context.diagnostics.map((diagnostic) => diagnostic.file)).toEqual(['assets/loop'])
  })
})

describe('invalid roots', () => {
  it('rejects a missing directory', async () => {
    const missing = join(await createOutput({}), 'missing')

    await expect(createBuildContext({ rootDir: missing })).rejects.toThrow(
      `Build output directory not found: ${missing}`,
    )
  })

  it('rejects a file', async () => {
    const file = join(await createOutput({ 'a.js': '' }), 'a.js')

    await expect(createBuildContext({ rootDir: file })).rejects.toThrow(
      `Build output path is not a directory: ${file}`,
    )
  })
})

describe('immutability', () => {
  it('freezes the context, metadata, and artifacts', async () => {
    const context = await createBuildContext({ rootDir: await createOutput({ 'a.js': '' }) })

    expect(Object.isFrozen(context)).toBe(true)
    expect(Object.isFrozen(context.metadata)).toBe(true)
    expect(Object.isFrozen(context.artifacts)).toBe(true)
    expect(Object.isFrozen(context.artifacts[0])).toBe(true)
    expect(Object.isFrozen(context.diagnostics)).toBe(true)
  })

  it('is read-only at the type level', () => {
    expectTypeOf<BuildArtifact['path']>().toEqualTypeOf<string>()
    expectTypeOf<ArtifactKind>().toEqualTypeOf<
      'script' | 'style' | 'html' | 'sourcemap' | 'asset' | 'other'
    >()

    const artifact: BuildArtifact = { path: 'a.js', kind: 'script', size: 0 }
    // @ts-expect-error -- artifacts are immutable
    artifact.size = 1

    expect(artifact.size).toBe(1)
  })
})
