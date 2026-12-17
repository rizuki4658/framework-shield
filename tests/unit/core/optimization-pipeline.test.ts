import { OPTIMIZABLE_ARTIFACT_KINDS, resolveConfig, runOptimization } from '@framework-shield/core'
import type {
  ArtifactWriter,
  BuildContext,
  OptimizationResult,
  Optimizer,
  OptimizerInput,
} from '@framework-shield/core'
import { describe, expect, it, vi } from 'vitest'
import { memoryBuild, script } from '../helpers/memory-build.js'
import type { MemoryFile } from '../helpers/memory-build.js'

function optimizer(
  id: string,
  optimize: (input: OptimizerInput) => Promise<string | undefined> | string | undefined,
  overrides: Partial<Optimizer> = {},
): Optimizer {
  return {
    id,
    safety: 'safe',
    artifactKinds: ['script'],
    optimize: (input) => Promise.resolve(optimize(input)),
    ...overrides,
  }
}

/** Removes every space. */
const stripSpaces = optimizer('strip-spaces', ({ content }) => content.replace(/ /g, ''))
/** Removes every semicolon. */
const stripSemicolons = optimizer('strip-semicolons', ({ content }) => content.replace(/;/g, ''))

function memoryWriter(failOn?: string): ArtifactWriter & { readonly written: Map<string, string> } {
  const written = new Map<string, string>()
  return {
    written,
    write: (path, content) => {
      if (path === failOn) {
        return Promise.reject(new Error('EACCES: permission denied'))
      }
      written.set(path, content)
      return Promise.resolve()
    },
  }
}

interface RunOptions {
  readonly optimize?: boolean
  readonly writer?: ArtifactWriter
}

async function run(
  optimizers: readonly Optimizer[],
  files: readonly MemoryFile[] | BuildContext,
  options: RunOptions = {},
): Promise<OptimizationResult> {
  const optimize = options.optimize ?? false
  return runOptimization({
    optimizers,
    build: Array.isArray(files) ? memoryBuild(files) : (files as BuildContext),
    config: resolveConfig({ optimize }),
    ...(options.writer === undefined ? {} : { writer: options.writer }),
  })
}

describe('runOptimization', () => {
  describe('dry run', () => {
    it('plans changes without calling the writer when optimize is disabled', async () => {
      const writer = memoryWriter()
      const write = vi.spyOn(writer, 'write')
      const result = await run([stripSpaces], [script('a.js', 'a = 1')], { writer })

      expect(write).not.toHaveBeenCalled()
      expect(result).toMatchObject({ mode: 'dry-run', status: 'completed' })
      expect(result.files).toEqual([
        { path: 'a.js', originalSize: 5, optimizedSize: 3, write: 'not-written' },
      ])
    })

    it('does not require a writer', async () => {
      await expect(run([stripSpaces], [script('a.js', 'a = 1')])).resolves.toMatchObject({
        mode: 'dry-run',
      })
    })
  })

  describe('apply', () => {
    it('writes the final content of every changed file in path order', async () => {
      const writer = memoryWriter()
      const result = await run(
        [stripSpaces],
        [script('b.js', 'b = 2'), script('a.js', 'a = 1'), script('c.js', 'c')],
        { optimize: true, writer },
      )

      expect(result).toMatchObject({ mode: 'apply', status: 'completed' })
      expect([...writer.written]).toEqual([
        ['a.js', 'a=1'],
        ['b.js', 'b=2'],
      ])
      expect(result.files.map((file) => [file.path, file.write])).toEqual([
        ['a.js', 'written'],
        ['b.js', 'written'],
      ])
    })

    it('requires a writer when optimize is enabled', async () => {
      await expect(run([stripSpaces], [], { optimize: true })).rejects.toThrow(
        'a writer is required when optimize is enabled',
      )
    })
  })

  describe('chained optimizers', () => {
    it('passes the output of each optimizer to the next, in the given order', async () => {
      const seen: string[] = []
      const record = optimizer('record', ({ content }) => {
        seen.push(content)
        return undefined
      })
      const result = await run(
        [stripSpaces, record, stripSemicolons],
        [script('a.js', 'a = 1; b = 2;')],
      )

      expect(seen).toEqual(['a=1;b=2;'])
      expect(result.files).toEqual([
        { path: 'a.js', originalSize: 13, optimizedSize: 6, write: 'not-written' },
      ])
    })

    it('traces every accepted step of the chain', async () => {
      const result = await run(
        [stripSpaces, stripSemicolons],
        [script('b.js', 'b = 2;'), script('a.js', 'a;')],
      )

      expect(result.changes).toEqual([
        { optimizerId: 'strip-spaces', path: 'b.js', beforeSize: 6, afterSize: 4 },
        { optimizerId: 'strip-semicolons', path: 'a.js', beforeSize: 2, afterSize: 1 },
        { optimizerId: 'strip-semicolons', path: 'b.js', beforeSize: 4, afterSize: 3 },
      ])
      expect(result.optimizers.map((r) => [r.optimizerId, r.status])).toEqual([
        ['strip-spaces', 'completed'],
        ['strip-semicolons', 'completed'],
      ])
    })

    it('measures sizes in UTF-8 bytes', async () => {
      const result = await run([stripSpaces], [script('a.js', 'é = 1')])

      expect(result.changes[0]).toMatchObject({ beforeSize: 6, afterSize: 4 })
    })

    it('discards changes that do not reduce the size', async () => {
      const grow = optimizer('grow', ({ content }) => `${content} `)
      const same = optimizer('same', ({ content }) => content.toUpperCase())
      const result = await run([grow, same], [script('a.js', 'abc')])

      expect(result.changes).toEqual([])
      expect(result.files).toEqual([])
      expect(result.status).toBe('completed')
    })

    it('gives optimizers only the artifact kinds they target', async () => {
      const seen: string[] = []
      const css = optimizer(
        'css',
        ({ artifact }) => {
          seen.push(artifact.path)
          return undefined
        },
        { artifactKinds: ['style'] },
      )
      const build = memoryBuild([
        script('a.js', 'x'),
        { path: 'a.css', kind: 'style', content: 'x' },
        { path: 'logo.png', kind: 'asset', content: new Uint8Array([0xff]) },
      ])
      const readBytes = vi.spyOn(build, 'readBytes')
      await run([css], build)

      expect(seen).toEqual(['a.css'])
      expect(readBytes.mock.calls).toEqual([['a.css']])
    })
  })

  describe('optimizer failures', () => {
    it('discards every change of a failed optimizer and keeps the others', async () => {
      const failOnB = optimizer('fail-on-b', ({ artifact, content }) => {
        if (artifact.path === 'b.js') {
          throw new Error('cannot parse')
        }
        return content.replace(/=/g, '')
      })
      const result = await run(
        [stripSpaces, failOnB, stripSemicolons],
        [script('a.js', 'a = 1;'), script('b.js', 'b = 2;')],
      )

      expect(result.status).toBe('partial')
      // `fail-on-b` changed a.js before failing on b.js; that change is discarded too.
      expect(result.files.map((file) => [file.path, file.optimizedSize])).toEqual([
        ['a.js', 3],
        ['b.js', 3],
      ])
      expect(result.changes.map((change) => change.optimizerId)).not.toContain('fail-on-b')
      expect(result.optimizers[1]).toMatchObject({ optimizerId: 'fail-on-b', status: 'failed' })
      expect(result.optimizers[1]?.diagnostics).toEqual([
        {
          level: 'warning',
          code: 'optimizer-failed',
          message: 'Optimizer "fail-on-b" failed: cannot parse. All of its changes were discarded.',
        },
      ])
    })

    it('treats a failed verification as a failure of the optimizer', async () => {
      const verified = optimizer('verified', ({ content }) => content.replace(/ /g, ''), {
        verify: ({ content }) =>
          content.includes('b') ? Promise.reject(new Error('unexpected token')) : Promise.resolve(),
      })
      const result = await run([verified], [script('a.js', 'a = 1'), script('b.js', 'b = 2')])

      expect(result.status).toBe('partial')
      expect(result.files).toEqual([])
      expect(result.optimizers[0]?.diagnostics).toEqual([
        {
          level: 'warning',
          code: 'verification-failed',
          message:
            'Optimizer "verified" produced invalid output for "b.js": unexpected token. ' +
            'All of its changes were discarded.',
        },
      ])
    })

    it('verifies the output, not the input', async () => {
      const verify = vi.fn(() => Promise.resolve())
      await run([optimizer('v', () => 'x', { verify })], [script('a.js', 'abc')])

      expect(verify).toHaveBeenCalledWith(expect.objectContaining({ content: 'x' }))
    })

    it.each<[string, Optimizer['optimize']]>([
      [
        'synchronous throws',
        () => {
          throw new Error('boom')
        },
      ],
      ['non-string output', () => Promise.resolve(42 as unknown as string)],
    ])('handles %s', async (_case, optimize) => {
      const result = await run([{ ...stripSpaces, optimize }], [script('a.js', 'a = 1')])

      expect(result.status).toBe('partial')
      expect(result.optimizers[0]?.status).toBe('failed')
    })

    it('redacts failure messages', async () => {
      const result = await run(
        [optimizer('evil', () => Promise.reject(new Error('\u001b[2Jbad')))],
        [script('a.js', 'a')],
      )

      expect(result.optimizers[0]?.diagnostics[0]?.message).toContain('�[2Jbad')
    })
  })

  describe('writer failures', () => {
    it('reports an error and which files were written, failed, or not written', async () => {
      const writer = memoryWriter('b.js')
      const result = await run(
        [stripSpaces],
        [script('a.js', 'a = 1'), script('b.js', 'b = 2'), script('c.js', 'c = 3')],
        { optimize: true, writer },
      )

      expect(result.status).toBe('error')
      expect(result.files.map((file) => [file.path, file.write])).toEqual([
        ['a.js', 'written'],
        ['b.js', 'failed'],
        ['c.js', 'not-written'],
      ])
      expect([...writer.written.keys()]).toEqual(['a.js'])
      expect(result.diagnostics).toEqual([
        {
          level: 'error',
          code: 'write-failed',
          message:
            'Failed to write "b.js": EACCES: permission denied. The build output may be ' +
            'partially optimized: 1 file(s) were written before the failure and 1 were not ' +
            'written.',
          file: 'b.js',
        },
      ])
    })

    it('takes precedence over optimizer failures', async () => {
      const failing = optimizer('failing', () => Promise.reject(new Error('x')))
      const result = await run([failing, stripSpaces], [script('a.js', 'a = 1')], {
        optimize: true,
        writer: memoryWriter('a.js'),
      })

      expect(result.status).toBe('error')
    })
  })

  describe('skipped artifacts', () => {
    async function skipped(files: readonly MemoryFile[]): Promise<OptimizationResult> {
      const result = await run([stripSpaces], files)
      expect(result.diagnostics.every((d) => d.code === 'optimization-skipped')).toBe(true)
      return result
    }

    it.each<[string, MemoryFile, string]>([
      [
        'a source map',
        { path: 'a.js.map', kind: 'sourcemap', content: '{}' },
        'its source map "a.js.map" would no longer match',
      ],
      [
        'a gzip variant',
        { path: 'a.js.gz', kind: 'other', content: 'x' },
        'its pre-compressed variant "a.js.gz" would no longer match',
      ],
      [
        'a brotli variant',
        { path: 'a.js.br', kind: 'other', content: 'x' },
        'its pre-compressed variant "a.js.br" would no longer match',
      ],
    ])('skips files with %s', async (_case, sibling, reason) => {
      const result = await skipped([script('a.js', 'a = 1'), sibling])

      expect(result.files).toEqual([])
      expect(result.diagnostics).toEqual([
        {
          level: 'warning',
          code: 'optimization-skipped',
          message: `Skipped "a.js" during optimization: ${reason}.`,
          file: 'a.js',
        },
      ])
    })

    it('lists every reason for a file', async () => {
      const result = await skipped([
        script('a.js', 'a = 1'),
        { path: 'a.js.map', kind: 'sourcemap', content: '{}' },
        { path: 'a.js.br', kind: 'other', content: 'x' },
      ])

      expect(result.diagnostics[0]?.message).toBe(
        'Skipped "a.js" during optimization: its source map "a.js.map" would no longer match; ' +
          'its pre-compressed variant "a.js.br" would no longer match.',
      )
    })

    function html(path: string, content: string): MemoryFile {
      return { path, kind: 'html', content }
    }

    it.each<[string, MemoryFile, string]>([
      [
        'a root-relative script URL',
        html('index.html', '<script src="/assets/a.js" integrity="sha384-x"></script>'),
        'assets/a.js',
      ],
      [
        'a relative URL from a nested HTML file',
        html('pages/about/index.html', '<script integrity="sha384-x" src="../../assets/a.js">'),
        'assets/a.js',
      ],
      [
        'a URL under a deployment base path',
        html('index.html', '<script src="/my-app/assets/a.js?v=1#x" integrity="sha384-x">'),
        'assets/a.js',
      ],
      [
        'a CDN URL',
        html('index.html', '<script src="https://cdn.example.com/assets/a.js" integrity=x>'),
        'assets/a.js',
      ],
      [
        'a link element with unquoted attributes',
        html('index.html', '<LINK rel=modulepreload href=/assets/a.js INTEGRITY=sha384-x>'),
        'assets/a.js',
      ],
      [
        'a ">" inside an earlier attribute',
        html('index.html', `<script data-x="a>b" src='/assets/a.js' integrity="sha384-x">`),
        'assets/a.js',
      ],
      [
        'a percent-encoded URL',
        html('index.html', '<script src="/assets/my%20app.js" integrity="sha384-x">'),
        'assets/my app.js',
      ],
    ])('skips files pinned by SRI through %s', async (_case, page, path) => {
      const result = await skipped([script(path, 'a = 1'), page])

      expect(result.files.map((file) => file.path)).not.toContain(path)
      expect(result.diagnostics.map((d) => d.message)).toContainEqual(
        `Skipped "${path}" during optimization: "${page.path}" pins its content with a ` +
          'Subresource Integrity hash.',
      )
    })

    it('does not skip files referenced without SRI or not referenced at all', async () => {
      const result = await run(
        [stripSpaces],
        [
          script('assets/a.js', 'a = 1'),
          script('assets/b.js', 'b = 2'),
          html(
            'index.html',
            '<script src="/assets/a.js"></script><script src="/other/b2.js" integrity="x">',
          ),
        ],
      )

      expect(result.diagnostics).toEqual([])
      expect(result.files.map((file) => file.path)).toEqual(['assets/a.js', 'assets/b.js'])
    })

    it('never passes a skipped file to an optimizer', async () => {
      const optimize = vi.fn(() => Promise.resolve(undefined))
      await run(
        [optimizer('spy', optimize)],
        [script('a.js', 'a'), { path: 'a.js.map', kind: 'sourcemap', content: '{}' }],
      )

      expect(optimize).not.toHaveBeenCalled()
    })

    it('skips files that are not valid UTF-8', async () => {
      const result = await skipped([
        { path: 'a.js', kind: 'script', content: new Uint8Array([0x61, 0x20, 0xff, 0x20]) },
      ])

      expect(result.files).toEqual([])
      expect(result.diagnostics[0]?.message).toBe(
        'Skipped "a.js" during optimization: it is not valid UTF-8 text.',
      )
    })

    it('keeps a byte order mark', async () => {
      const writer = memoryWriter()
      await run([stripSpaces], [script('a.js', '﻿a = 1')], { optimize: true, writer })

      expect(writer.written.get('a.js')).toBe('﻿a=1')
    })
  })

  describe('validation', () => {
    it.each<[string, Optimizer, string]>([
      [
        'ids that are not kebab-case',
        { ...stripSpaces, id: 'StripSpaces' },
        'id must be kebab-case',
      ],
      [
        'optimizers that are not safe',
        { ...stripSpaces, safety: 'review' as 'safe' },
        'only safe optimizers can be run',
      ],
      [
        'binary artifact kinds',
        { ...stripSpaces, artifactKinds: ['asset' as 'script'] },
        'artifactKinds must be a non-empty list of script, style, html',
      ],
      ['empty artifact kinds', { ...stripSpaces, artifactKinds: [] }, 'artifactKinds must be'],
      [
        'missing optimize functions',
        { ...stripSpaces, optimize: undefined as unknown as Optimizer['optimize'] },
        'optimize must be a function',
      ],
    ])('rejects %s', async (_case, invalid, problem) => {
      await expect(run([invalid], [])).rejects.toThrow(problem)
    })

    it('rejects duplicate ids and reports every problem at once', async () => {
      await expect(
        run([stripSpaces, stripSpaces, { ...stripSemicolons, id: 'Bad' }], [], { optimize: true }),
      ).rejects.toThrow(
        [
          'Invalid optimization pipeline:',
          '  - duplicate optimizer id "strip-spaces"',
          '  - optimizer "Bad": id must be kebab-case',
          '  - a writer is required when optimize is enabled',
        ].join('\n'),
      )
    })

    it('limits optimizers to text artifact kinds', () => {
      expect(OPTIMIZABLE_ARTIFACT_KINDS).toEqual(['script', 'style', 'html'])
    })
  })

  it('returns an immutable result', async () => {
    const result = await run([stripSpaces], [script('a.js', 'a = 1')])

    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result.files)).toBe(true)
    expect(Object.isFrozen(result.files[0])).toBe(true)
    expect(Object.isFrozen(result.changes[0])).toBe(true)
    expect(Object.isFrozen(result.optimizers[0])).toBe(true)
  })

  it('accepts no optimizers', async () => {
    const result = await run([], [script('a.js', 'a = 1')])

    expect(result).toMatchObject({ status: 'completed', files: [], changes: [] })
  })
})

describe('Optimizer types', () => {
  it('rejects invalid optimizers at compile time', () => {
    // @ts-expect-error only safe optimizers exist
    const review: Optimizer = { ...stripSpaces, safety: 'review' }
    // @ts-expect-error binary artifact kinds cannot be optimized
    const asset: Optimizer = { ...stripSpaces, artifactKinds: ['asset'] }

    expect([review, asset]).toHaveLength(2)
  })
})
