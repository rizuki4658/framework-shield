// Helpers shared by the compatibility runners (vite.mjs, nuxt.mjs): packing
// the packages, finding Node.js binaries, installing temporary consumer
// projects, running commands, and recording results.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

export const REPO = fileURLToPath(new URL('../..', import.meta.url))

/** Strips colors, so output can be matched. */
export const plain = (text) => stripVTControlCharacters(text)

export const isInside = (dir, path) => {
  const rel = relative(dir, path)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..')
}

/** The Node.js binary of an exact version: from NODE_x_y_z, or from nvm. */
export function nodeBinary(version) {
  const variable = `NODE_${version.replaceAll('.', '_')}`
  const path =
    process.env[variable] ??
    join(
      process.env.NVM_DIR ?? join(homedir(), '.nvm'),
      'versions',
      'node',
      `v${version}`,
      'bin',
      'node',
    )
  if (!existsSync(path)) {
    throw new Error(`Node.js ${version} not found. Install it with nvm or set ${variable}.`)
  }
  const reported = execFileSync(path, ['--version'], { encoding: 'utf8' }).trim()
  if (reported !== `v${version}`) {
    throw new Error(`The Node.js binary for ${version} reports ${reported}.`)
  }
  return path
}

/**
 * Builds `adapter` and its dependencies, then packs Core and the adapter.
 * Returns each tarball by package name (`core`, `vite`, `nuxt`).
 */
export function pack(work, adapter) {
  const packs = join(work, 'packs')
  mkdirSync(packs)
  execFileSync('pnpm', ['exec', 'turbo', 'build', `--filter=@framework-shield/${adapter}...`], {
    cwd: REPO,
    stdio: 'ignore',
  })
  for (const name of ['core', adapter]) {
    execFileSync('pnpm', ['pack', '--pack-destination', packs], {
      cwd: join(REPO, 'packages', name),
      stdio: 'ignore',
    })
  }
  return Object.fromEntries(
    readdirSync(packs).map((file) => {
      const name = file.startsWith('framework-shield-core-') ? 'core' : adapter
      const sha256 = createHash('sha256')
        .update(readFileSync(join(packs, file)))
        .digest('hex')
      return [name, { file, path: join(packs, file), sha256 }]
    }),
  )
}

/** Installs a temporary consumer project, never through the workspace. */
export function install(dir, label) {
  const result = spawnSync(
    'pnpm',
    [
      'install',
      '--ignore-workspace',
      '--config.strict-peer-dependencies=false',
      '--config.update-notifier=false',
    ],
    { cwd: dir, encoding: 'utf8', timeout: 600_000 },
  )
  if (result.status !== 0) {
    throw new Error(`pnpm install failed for ${label}:\n${result.stdout}${result.stderr}`)
  }
}

/** Problems with packages that resolve outside of the project or into the repository. */
export function outsideProject(dir, resolved) {
  return Object.entries(resolved)
    .filter(([, path]) => !isInside(dir, path) || isInside(REPO, path))
    .map(([name]) => `${name} does not resolve inside the consumer project`)
}

/** Runs a script with a Node.js binary, without colors, and collects its output. */
export function run(node, script, args, { cwd, env = {}, timeout }) {
  const result = spawnSync(node, [script, ...args], {
    cwd,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env },
  })
  return { status: result.status, out: plain(`${result.stdout}${result.stderr}`) }
}

/** Collects failed expectations of one scenario. */
export function expectations() {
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

export function readJson(dir, path) {
  try {
    return JSON.parse(readFileSync(join(dir, path), 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Runs `body` with a temporary directory, removed afterwards: on success, on
 * failure, and on SIGINT or SIGTERM.
 */
export async function withWorkdir(body) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'fs-compat-')))
  const interrupt = (signal) => {
    rmSync(work, { recursive: true, force: true })
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    return await body(work)
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    rmSync(work, { recursive: true, force: true })
  }
}

/** Records and prints results; `summary()` prints the totals and sets the exit code. */
export function recorder() {
  const results = []
  return {
    record(scenario, failed, note) {
      results.push({ scenario, failed, note })
      const mark = note !== undefined ? '–' : failed.length === 0 ? '✓' : '✗'
      console.log(
        `  ${mark} ${scenario}${note ? ` (${note})` : ''}${failed.length > 0 ? `: ${failed.join('; ')}` : ''}`,
      )
    },
    summary() {
      const failures = results.filter((r) => r.failed.length > 0)
      const skipped = results.filter((r) => r.note !== undefined && r.failed.length === 0)
      console.log(
        `\n${String(results.length - failures.length - skipped.length)} passed, ` +
          `${String(skipped.length)} not applicable, ${String(failures.length)} failed.`,
      )
      if (failures.length > 0) {
        process.exitCode = 1
      }
    },
  }
}

export function printTarballs(packs) {
  console.log('Tarballs:')
  for (const { file, sha256 } of Object.values(packs)) console.log(`  ${file} sha256:${sha256}`)
}
