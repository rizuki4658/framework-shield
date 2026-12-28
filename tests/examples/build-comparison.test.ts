// Build comparison (Phase 8 STEP 4): examples/vite and examples/nuxt built
// without and with the adapter must produce the same output, file for file.
//
// Each example is built three times in the same directory: without the
// adapter, with it, and without it again. The second build without the adapter
// is the control: a file may differ between the builds with and without the
// adapter only if it also differs between the two builds without it (the
// bundler's own nondeterminism), and only in values the normalization below
// explains. The normalization must also make the control builds identical.

import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const VITE_EXAMPLE = join(REPO, 'examples', 'vite')
const NUXT_EXAMPLE = join(REPO, 'examples', 'nuxt')
const TIMEOUT = 300_000

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Every file below `dir` by relative POSIX path. Symbolic links are not expected. */
function snapshot(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  const walk = (path: string): void => {
    const stats = lstatSync(path)
    if (stats.isSymbolicLink()) throw new Error(`unexpected symbolic link ${relative(dir, path)}`)
    if (stats.isDirectory()) {
      for (const name of readdirSync(path).sort()) walk(join(path, name))
    } else {
      files.set(relative(dir, path).split('\\').join('/'), readFileSync(path))
    }
  }
  walk(dir)
  return files
}

const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex')

/** The ETag Nitro writes into its public asset manifest: size and SHA-1 of the content. */
function nitroEtag(content: Buffer): string {
  const digest = createHash('sha1').update(content).digest('base64').replace(/=+$/, '')
  return `"${content.length.toString(16)}-${digest.slice(0, 27)}"`
}

interface Window {
  readonly start: number
  readonly end: number
}

/**
 * The content of `path` with the values that differ between identical builds
 * replaced, each found by comparing two builds without the adapter:
 *
 * - ISO dates and millisecond timestamps within the time of the builds (Nitro's
 *   build date, Nuxt's build timestamp, `prerenderedAt`, asset `mtime`s);
 * - in Nitro's public asset manifest, the order of the entries, and the ETags
 *   once they are checked against the files they describe (they are derived
 *   from contents that contain timestamps).
 */
function normalize(
  path: string,
  files: ReadonlyMap<string, Buffer>,
  window: Window,
  problems: string[],
): string {
  const inWindow = (time: number) => time >= window.start && time <= window.end
  let text = (files.get(path) ?? Buffer.alloc(0)).toString('utf8')
  text = text
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, (date) =>
      inWindow(Date.parse(date)) ? '<date>' : date,
    )
    .replace(/(?<!\d)1\d{12}(?!\d)/g, (time) => (inWindow(Number(time)) ? '<timestamp>' : time))
  if (path === 'server/chunks/nitro/nitro.mjs') {
    const start = text.indexOf('const assets = {')
    const end = text.indexOf('\n};', start)
    if (start === -1 || end === -1) {
      problems.push(`${path}: the public asset manifest was not found`)
      return text
    }
    const assets = JSON.parse(text.slice(start + 'const assets = '.length, end + 2)) as Record<
      string,
      { etag: string; path: string; size: number }
    >
    const sorted = Object.keys(assets)
      .sort()
      .map((key) => {
        const entry = assets[key] ?? { etag: '', path: '', size: 0 }
        const file = files.get(posix.normalize(posix.join('server', entry.path)))
        if (file === undefined || nitroEtag(file) !== entry.etag || file.length !== entry.size) {
          problems.push(`${path}: the manifest entry of ${key} does not match its file`)
        }
        return [key, { ...entry, etag: '<checked>' }]
      })
    text = `${text.slice(0, start)}const assets = ${JSON.stringify(Object.fromEntries(sorted), null, 2)}${text.slice(end + 2)}`
  }
  return text
}

interface Builds {
  readonly without: Map<string, Buffer>
  readonly withAdapter: Map<string, Buffer>
  readonly control: Map<string, Buffer>
  readonly window: Window
}

interface Comparison {
  readonly files: number
  /** Files that differ between the builds with and without the adapter, raw. */
  readonly normalized: string[]
  readonly problems: string[]
}

function compare({ without, withAdapter, control, window }: Builds): Comparison {
  const problems: string[] = []
  const paths = (files: Map<string, Buffer>) => [...files.keys()].sort().join('\n')
  if (paths(withAdapter) !== paths(without)) problems.push('the file lists differ with the adapter')
  if (paths(control) !== paths(without)) problems.push('the file lists differ between the controls')

  const normalized: string[] = []
  for (const [path, content] of without) {
    const adapted = withAdapter.get(path)
    const repeated = control.get(path)
    if (adapted === undefined || repeated === undefined) continue
    const controlDiffers = sha256(content) !== sha256(repeated)
    if (controlDiffers) {
      const reference = normalize(path, without, window, problems)
      if (normalize(path, control, window, problems) !== reference) {
        problems.push(`${path}: the normalization does not explain the control difference`)
      }
    }
    if (sha256(content) === sha256(adapted)) continue
    normalized.push(path)
    if (!controlDiffers) {
      problems.push(`${path}: differs only with the adapter`)
    } else if (
      normalize(path, withAdapter, window, problems) !== normalize(path, without, window, problems)
    ) {
      problems.push(`${path}: differs with the adapter after normalization`)
    }
  }
  return { files: without.size, normalized, problems }
}

function run(cwd: string, args: readonly string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name !== 'NODE_ENV' && name !== 'TEST' && !name.startsWith('VITEST'),
    ),
  )
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: TIMEOUT,
    env: { ...env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
  const output = `${result.stdout}${result.stderr}`
  if (result.status !== 0) throw new Error(`build failed:\n${output}`)
  return output
}

/** Builds without, with, and again without the adapter; `build` returns its log. */
function buildThree(
  output: string,
  configure: (adapter: boolean) => void,
  build: () => string,
): Builds & { readonly logs: readonly string[] } {
  const start = Date.now() - 60_000
  const logs: string[] = []
  const snapshots: Map<string, Buffer>[] = []
  for (const adapter of [false, true, false]) {
    rmSync(output, { recursive: true, force: true })
    configure(adapter)
    logs.push(build())
    snapshots.push(snapshot(output))
  }
  const [without, withAdapter, control] = snapshots as [
    Map<string, Buffer>,
    Map<string, Buffer>,
    Map<string, Buffer>,
  ]
  return { without, withAdapter, control, window: { start, end: Date.now() + 60_000 }, logs }
}

describe('build comparison', () => {
  it(
    'examples/vite: the output is byte for byte the same without and with the plugin',
    () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fs-compare-vite-')))
      dirs.push(dir)
      for (const entry of ['index.html', 'src', 'package.json']) {
        cpSync(join(VITE_EXAMPLE, entry), join(dir, entry), { recursive: true })
      }
      symlinkSync(join(VITE_EXAMPLE, 'node_modules'), join(dir, 'node_modules'), 'dir')
      const vite = join(VITE_EXAMPLE, 'node_modules', 'vite', 'bin', 'vite.js')

      const builds = buildThree(
        join(dir, 'dist'),
        (adapter) => {
          writeFileSync(
            join(dir, 'vite.config.mjs'),
            adapter
              ? "import { frameworkShield } from '@framework-shield/vite'\n" +
                  "export default { plugins: [frameworkShield({ report: { json: 'reports/fs.json' } })] }\n"
              : 'export default {}\n',
          )
        },
        () => run(dir, [vite, 'build']),
      )
      const result = compare(builds)

      expect(builds.logs.map((log) => log.includes('Framework Shield\nAudit:'))).toEqual([
        false,
        true,
        false,
      ])
      expect(existsSync(join(dir, 'reports', 'fs.json'))).toBe(true)
      expect(builds.without.has('index.html')).toBe(true)
      expect(result.problems).toEqual([])
      expect(result.normalized).toEqual([])
      // The control builds are identical too: Vite needs no normalization here.
      expect([...builds.without].map(([p, c]) => [p, sha256(c)])).toEqual(
        [...builds.control].map(([p, c]) => [p, sha256(c)]),
      )
    },
    TIMEOUT,
  )

  it(
    'examples/nuxt: the output is the same without and with the module, apart from build timestamps',
    () => {
      // Inside examples/nuxt, like tests/examples/nuxt.test.ts: Nuxt writes to
      // node_modules/.cache, which a symlinked node_modules would share.
      const dir = join(NUXT_EXAMPLE, `.fs-test-${randomBytes(4).toString('hex')}`)
      dirs.push(dir)
      for (const entry of ['app', 'public']) {
        cpSync(join(NUXT_EXAMPLE, entry), join(dir, entry), { recursive: true })
      }
      const nuxi = join(NUXT_EXAMPLE, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs')

      const builds = buildThree(
        join(dir, '.output'),
        (adapter) => {
          rmSync(join(dir, '.nuxt'), { recursive: true, force: true })
          // A fixed buildId: Nuxt otherwise generates a random UUID per build,
          // which ends up in 6 files and a file name (see docs/quality.md).
          writeFileSync(
            join(dir, 'nuxt.config.ts'),
            'export default defineNuxtConfig({\n' +
              "  compatibilityDate: '2026-12-01',\n" +
              "  buildId: 'build-comparison',\n" +
              "  routeRules: { '/about': { prerender: true } },\n" +
              (adapter
                ? "  modules: ['@framework-shield/nuxt'],\n" +
                  "  frameworkShield: { report: { json: 'reports/fs.json' } },\n"
                : '') +
              '})\n',
          )
        },
        () => run(NUXT_EXAMPLE, [nuxi, 'build', relative(NUXT_EXAMPLE, dir)]),
      )
      const result = compare(builds)

      expect(builds.logs.map((log) => log.includes('Framework Shield\nAudit:'))).toEqual([
        false,
        true,
        false,
      ])
      expect(existsSync(join(dir, 'reports', 'fs.json'))).toBe(true)
      expect(builds.without.has('public/about/index.html')).toBe(true)
      expect(result.problems).toEqual([])
      // Every file that differs is one the control builds show to differ by
      // timestamps alone; the list is pinned so a new one is investigated.
      expect(result.normalized.sort()).toEqual([
        'nitro.json',
        'public/_nuxt/builds/latest.json',
        'public/_nuxt/builds/meta/build-comparison.json',
        'public/about/_payload.json',
        'public/about/index.html',
        'server/chunks/nitro/nitro.mjs',
      ])
    },
    TIMEOUT,
  )
})
