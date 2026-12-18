// Vite compatibility matrix for @framework-shield/vite (`pnpm test:compat`).
//
// Packs @framework-shield/core and @framework-shield/vite with `pnpm pack`,
// installs the tarballs and a pinned Vite into temporary vanilla projects, and
// runs the real Vite CLI under each Node.js version. Nothing resolves through
// the workspace: an install or resolution problem fails the run.
//
// Needs registry access or a populated pnpm store for Vite and its
// dependencies, and the Node.js binaries below: through nvm (NVM_DIR), or
// NODE_20_19_1 / NODE_22_24_0 with the path of each binary.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const SUPPORTED = ['5.4.21', '6.4.6', '7.3.8', '8.4.4']
const REJECTED = ['4.5.14']
const NODES = ['20.19.1', '22.24.0']
const TIMEOUT = 120_000

/** Strips colors, so output can be matched. */
const plain = (text) => stripVTControlCharacters(text)
const isInside = (dir, path) => {
  const rel = relative(dir, path)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..')
}

function nodeBinary(version) {
  const path =
    process.env[`NODE_${version.replaceAll('.', '_')}`] ??
    join(
      process.env.NVM_DIR ?? join(homedir(), '.nvm'),
      'versions',
      'node',
      `v${version}`,
      'bin',
      'node',
    )
  if (!existsSync(path)) {
    throw new Error(
      `Node.js ${version} not found. Install it with nvm or set NODE_${version.replaceAll('.', '_')}.`,
    )
  }
  const reported = execFileSync(path, ['--version'], { encoding: 'utf8' }).trim()
  if (reported !== `v${version}`) {
    throw new Error(`The Node.js binary for ${version} reports ${reported}.`)
  }
  return path
}

function pack(work) {
  const packs = join(work, 'packs')
  mkdirSync(packs)
  execFileSync('pnpm', ['exec', 'turbo', 'build', '--filter=@framework-shield/vite...'], {
    cwd: REPO,
    stdio: 'ignore',
  })
  for (const name of ['core', 'vite']) {
    execFileSync('pnpm', ['pack', '--pack-destination', packs], {
      cwd: join(REPO, 'packages', name),
      stdio: 'ignore',
    })
  }
  return Object.fromEntries(
    readdirSync(packs).map((file) => {
      const name = file.startsWith('framework-shield-core-') ? 'core' : 'vite'
      const sha256 = createHash('sha256')
        .update(readFileSync(join(packs, file)))
        .digest('hex')
      return [name, { file, path: join(packs, file), sha256 }]
    }),
  )
}

const CONFIG = `import { frameworkShield } from '@framework-shield/vite'
const e = process.env
export default {
  build: { sourcemap: e.FS_MAPS === '1', write: e.FS_NOWRITE !== '1' },
  ...(e.FS_APP === '1'
    ? {
        builder: {},
        environments: {
          client: {},
          ssr: { build: { outDir: 'dist-ssr', rollupOptions: { input: 'src/server.js' } } },
        },
      }
    : {}),
  plugins: [
    frameworkShield({
      sourceMaps: 'forbid',
      failOn: e.FS_FAILON ?? 'critical',
      audit: e.FS_NOAUDIT !== '1',
      optimize: e.FS_OPTIMIZE === '1',
      ...(e.FS_REPORT ? { report: { json: e.FS_REPORT } } : {}),
      ...(e.FS_BUDGET
        ? { budgets: { compression: 'none', script: { total: Number(e.FS_BUDGET) } } }
        : {}),
    }),
  ],
}
`
const MAIN = 'console.log("client")\n'

function createProject(work, vite, packs) {
  const dir = join(work, `vite-${vite}`)
  mkdirSync(join(dir, 'src'), { recursive: true })
  const tarballs = {
    '@framework-shield/core': `file:${packs.core.path}`,
    '@framework-shield/vite': `file:${packs.vite.path}`,
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `compat-vite-${vite}`,
        private: true,
        type: 'module',
        dependencies: { ...tarballs, vite },
        pnpm: {
          // The adapter tarball depends on core@0.1.0: take it from the tarball too.
          overrides: tarballs,
          // esbuild (Vite 4 to 7) installs its platform binary in a build script.
          onlyBuiltDependencies: ['esbuild'],
        },
      },
      null,
      2,
    ),
  )
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><body><script type="module" src="/src/main.js"></script></body></html>\n',
  )
  writeFileSync(join(dir, 'src', 'main.js'), MAIN)
  writeFileSync(join(dir, 'src', 'server.js'), 'export const render = () => "ssr"\n')
  writeFileSync(join(dir, 'vite.config.mjs'), CONFIG)
  const install = spawnSync(
    'pnpm',
    [
      'install',
      '--ignore-workspace',
      '--config.strict-peer-dependencies=false',
      '--config.update-notifier=false',
    ],
    { cwd: dir, encoding: 'utf8', timeout: 300_000 },
  )
  if (install.status !== 0) {
    throw new Error(`pnpm install failed for Vite ${vite}:\n${install.stdout}${install.stderr}`)
  }
  return dir
}

/** Checks that the installed adapter is the tarball and resolves this project's Vite. */
function checkResolution(dir, vite) {
  const adapter = realpathSync(join(dir, 'node_modules', '@framework-shield', 'vite'))
  const fromAdapter = createRequire(join(adapter, 'package.json'))
  const vitePkg = realpathSync(fromAdapter.resolve('vite/package.json'))
  const corePkg = realpathSync(fromAdapter.resolve('@framework-shield/core/package.json'))
  const problems = []
  for (const [name, path] of [
    ['adapter', adapter],
    ['vite', vitePkg],
    ['core', corePkg],
  ]) {
    if (!isInside(dir, path) || isInside(REPO, path)) {
      problems.push(`${name} does not resolve inside the consumer project`)
    }
  }
  const resolved = JSON.parse(readFileSync(vitePkg, 'utf8')).version
  if (resolved !== vite) {
    problems.push(`the adapter resolves Vite ${resolved}, expected ${vite}`)
  }
  return problems
}

function viteCli(dir, node, args, env = {}) {
  const result = spawnSync(node, [join(dir, 'node_modules', 'vite', 'bin', 'vite.js'), ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: TIMEOUT,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env },
  })
  return { status: result.status, out: plain(`${result.stdout}${result.stderr}`) }
}

/** Collects failed expectations of one scenario. */
function expectations() {
  const failed = []
  return {
    failed,
    status: (run, status) => {
      if (run.status !== status)
        failed.push(`exit code ${String(run.status)}, expected ${String(status)}`)
    },
    has: (run, text) => {
      if (!(typeof text === 'string' ? run.out.includes(text) : text.test(run.out))) {
        failed.push(`output lacks ${String(text)}`)
      }
    },
    lacks: (run, text) => {
      if (typeof text === 'string' ? run.out.includes(text) : text.test(run.out)) {
        failed.push(`output contains ${String(text)}`)
      }
    },
    ok: (condition, message) => {
      if (!condition) failed.push(message)
    },
  }
}

function readReport(dir, path) {
  try {
    return JSON.parse(readFileSync(join(dir, path), 'utf8'))
  } catch {
    return undefined
  }
}

const AUDIT_FAILED =
  '[framework-shield] Build failed: The audit found 1 finding at or above "medium".'

const BUILD_SCENARIOS = {
  'clean build': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'])
    e.status(run, 0)
    e.has(run, 'Result: pass')
    e.lacks(run, 'Build failed')
  },
  'audit failure fails the build': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], { FS_MAPS: '1', FS_FAILON: 'medium' })
    e.status(run, 1)
    e.has(run, 'Result: fail')
    e.has(run, AUDIT_FAILED)
  },
  'default failOn': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], { FS_MAPS: '1' })
    e.status(run, 0)
    e.has(run, 'medium 1')
    e.has(run, 'Result: pass')
  },
  'SSR build skipped': (dir, node, e) => {
    const run = viteCli(dir, node, ['build', '--ssr', 'src/server.js', '--outDir', 'dist-ssr'])
    e.status(run, 0)
    e.has(run, /\[framework-shield\] Audit skipped: this is a (server \(SSR\)|"server") build/)
    e.lacks(run, 'Result:')
  },
  'build.write false skipped': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], { FS_NOWRITE: '1' })
    e.status(run, 0)
    e.has(run, '[framework-shield] Audit skipped: build.write is false')
  },
  'audit false skipped': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], {
      FS_NOAUDIT: '1',
      FS_MAPS: '1',
      FS_FAILON: 'medium',
    })
    e.status(run, 0)
    e.has(run, '[framework-shield] Audit skipped: audit is disabled')
  },
  'build error kept': (dir, node, e) => {
    writeFileSync(join(dir, 'src', 'main.js'), 'export const = ;\n')
    try {
      const run = viteCli(dir, node, ['build'], { FS_MAPS: '1', FS_FAILON: 'medium' })
      e.status(run, 1)
      e.has(run, '[framework-shield] Audit skipped: the build failed')
      e.has(run, /Unexpected token|PARSE_ERROR/)
      e.lacks(run, '[framework-shield] Build failed')
    } finally {
      writeFileSync(join(dir, 'src', 'main.js'), MAIN)
    }
  },
  'JSON report written': (dir, node, e) => {
    rmSync(join(dir, 'reports'), { recursive: true, force: true })
    const passed = viteCli(dir, node, ['build'], { FS_REPORT: 'reports/fs.json' })
    e.status(passed, 0)
    e.has(passed, '[framework-shield] Report written to reports/fs.json')
    const first = readReport(dir, 'reports/fs.json')
    e.ok(
      first?.schemaVersion === 1 && first.outcome.failBuild === false,
      'passing report not written',
    )
    const failed = viteCli(dir, node, ['build'], {
      FS_REPORT: 'reports/fs.json',
      FS_MAPS: '1',
      FS_FAILON: 'medium',
    })
    e.status(failed, 1)
    e.ok(
      readReport(dir, 'reports/fs.json')?.outcome.failBuild === true,
      'failing report not written',
    )
  },
  'JSON report inside outDir rejected': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], { FS_REPORT: 'dist/fs.json' })
    e.status(run, 1)
    e.has(run, 'report.json: "dist/fs.json" is inside build.outDir ("dist")')
    e.lacks(run, 'Result:')
  },
  'JSON report inside publicDir rejected': (dir, node, e) => {
    const run = viteCli(dir, node, ['build'], { FS_REPORT: 'public/fs.json' })
    e.status(run, 1)
    e.has(run, 'report.json: "public/fs.json" is inside publicDir ("public")')
    e.lacks(run, 'Result:')
  },
  'vite build --app: client audited, SSR skipped': (dir, node, e, vite) => {
    if (vite.startsWith('5.')) return 'not applicable: Vite 5 has no --app'
    const run = viteCli(dir, node, ['build', '--app'], { FS_APP: '1' })
    e.status(run, 0)
    e.ok((run.out.match(/Result: pass/g) ?? []).length === 1, 'client output not audited once')
    e.has(run, '[framework-shield] Audit skipped: this is a "server" build')
    e.ok(existsSync(join(dir, 'dist-ssr')), 'SSR environment not built')
  },
}

async function freePort() {
  return new Promise((resolvePort) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

/** Starts a long-running Vite command and waits on its output. */
function start(dir, node, args, env) {
  const child = spawn(node, [join(dir, 'node_modules', 'vite', 'bin', 'vite.js'), ...args], {
    cwd: dir,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env },
  })
  const state = { out: '', exit: undefined }
  child.stdout.on('data', (data) => (state.out += plain(String(data))))
  child.stderr.on('data', (data) => (state.out += plain(String(data))))
  child.on('exit', (code) => (state.exit = code))
  return {
    state,
    waitFor: async (predicate, ms = 30_000) => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (predicate(state.out)) return true
        if (state.exit !== undefined) return false
        await new Promise((r) => setTimeout(r, 100))
      }
      return false
    },
    stop: () => {
      if (state.exit === undefined) child.kill('SIGTERM')
    },
  }
}

const count = (text, pattern) => (text.match(pattern) ?? []).length

const LIVE_SCENARIOS = {
  'development server unaffected': async (dir, node, e) => {
    const build = viteCli(dir, node, ['build'], { FS_OPTIMIZE: '1' })
    e.has(build, '[framework-shield] optimize is enabled')
    const port = await freePort()
    const dev = start(dir, node, ['--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
      FS_OPTIMIZE: '1',
    })
    try {
      e.ok(await dev.waitFor((out) => out.includes(`:${String(port)}`)), 'dev server did not start')
      const response = await fetch(`http://127.0.0.1:${String(port)}/`)
      e.ok(response.status === 200, `dev server answered ${String(response.status)}`)
      await new Promise((r) => setTimeout(r, 500))
      e.ok(!dev.state.out.includes('[framework-shield]'), 'the plugin ran in the dev server')
    } finally {
      dev.stop()
    }
  },
  'watch mode': async (dir, node, e) => {
    rmSync(join(dir, 'reports'), { recursive: true, force: true })
    const watch = start(dir, node, ['build', '--watch'], {
      FS_BUDGET: '2000',
      FS_FAILON: 'medium',
      FS_REPORT: 'reports/watch.json',
    })
    const settle = () => new Promise((r) => setTimeout(r, 500))
    try {
      e.ok(await watch.waitFor((out) => count(out, /Result: /g) >= 1), 'no initial audit')
      e.ok(watch.state.out.includes('Result: pass'), 'initial build did not pass')
      e.ok(readReport(dir, 'reports/watch.json')?.outcome.failBuild === false, 'initial report')
      await settle()

      writeFileSync(join(dir, 'src', 'main.js'), `console.log("${'x'.repeat(5000)}")\n`)
      e.ok(
        await watch.waitFor((out) => count(out, /Result: /g) >= 2),
        'no audit after the failing rebuild',
      )
      await settle()
      e.ok(watch.state.out.includes('Result: fail'), 'failing rebuild did not fail the audit')
      e.ok(watch.state.out.includes(AUDIT_FAILED), 'audit failure not printed')
      e.ok(watch.state.exit === undefined, `watcher exited (${String(watch.state.exit)})`)
      e.ok(readReport(dir, 'reports/watch.json')?.outcome.failBuild === true, 'failing report')

      writeFileSync(join(dir, 'src', 'main.js'), MAIN)
      e.ok(await watch.waitFor((out) => count(out, /Result: /g) >= 3), 'no audit after the fix')
      await settle()
      e.ok(count(watch.state.out, /Result: pass/g) === 2, 'fixed rebuild did not pass')
      e.ok(watch.state.exit === undefined, `watcher exited (${String(watch.state.exit)})`)
      e.ok(
        readReport(dir, 'reports/watch.json')?.outcome.failBuild === false,
        'report not replaced',
      )
    } finally {
      watch.stop()
      writeFileSync(join(dir, 'src', 'main.js'), MAIN)
    }
  },
}

async function main() {
  const nodes = NODES.map((version) => [version, nodeBinary(version)])
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'fs-compat-')))
  const results = []
  const record = (vite, node, scenario, failed, note) => {
    results.push({ vite, node, scenario, failed, note })
    const mark = note !== undefined ? '–' : failed.length === 0 ? '✓' : '✗'
    console.log(
      `  ${mark} ${scenario}${note ? ` (${note})` : ''}${failed.length > 0 ? `: ${failed.join('; ')}` : ''}`,
    )
  }
  try {
    const packs = pack(work)
    console.log('Tarballs:')
    for (const { file, sha256 } of Object.values(packs)) console.log(`  ${file} sha256:${sha256}`)

    for (const vite of [...SUPPORTED, ...REJECTED]) {
      const dir = createProject(work, vite, packs)
      const resolution = checkResolution(dir, vite)
      for (const [nodeVersion, node] of nodes) {
        console.log(`Vite ${vite} on Node.js ${nodeVersion}`)
        record(vite, nodeVersion, 'adapter resolves the project Vite', resolution)
        if (REJECTED.includes(vite)) {
          const e = expectations()
          const run = viteCli(dir, node, ['build'])
          e.status(run, 1)
          e.has(
            run,
            `The Framework Shield Vite plugin supports Vite 5, 6, 7, 8, but this is Vite ${vite}. ` +
              'Use the Framework Shield CLI to audit the build output instead.',
          )
          record(vite, nodeVersion, 'rejected with a clear error', e.failed)
          continue
        }
        for (const [name, scenario] of Object.entries({ ...BUILD_SCENARIOS, ...LIVE_SCENARIOS })) {
          const e = expectations()
          let note
          try {
            note = (await scenario(dir, node, e, vite)) ?? undefined
          } catch (error) {
            e.failed.push(`threw ${String(error)}`)
          }
          record(vite, nodeVersion, name, e.failed, note)
        }
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  const failures = results.filter((r) => r.failed.length > 0)
  const skipped = results.filter((r) => r.note !== undefined && r.failed.length === 0)
  console.log(
    `\n${String(results.length - failures.length - skipped.length)} passed, ` +
      `${String(skipped.length)} not applicable, ${String(failures.length)} failed.`,
  )
  if (failures.length > 0) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
