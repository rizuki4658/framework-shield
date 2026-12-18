// Nuxt compatibility matrix for @framework-shield/nuxt (`pnpm test:compat:nuxt`).
//
// Packs @framework-shield/core and @framework-shield/nuxt with `pnpm pack`,
// installs the tarballs and a pinned Nuxt into temporary projects, and runs the
// real `nuxi build` (Nitro preset node-server) and `nuxi generate` (static)
// under each Node.js version, with the Vite builder. Audit evidence comes from
// the JSON reports, not from the terminal. Nothing resolves through the
// workspace: an install or resolution problem fails the run.
//
// Needs registry access or a populated pnpm store, and the Node.js binaries
// below: through nvm (NVM_DIR), or NODE_x_y_z with the path of each binary.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  expectations,
  install,
  nodeBinary,
  outsideProject,
  pack,
  printTarballs,
  readJson,
  recorder,
  run,
  withWorkdir,
} from './shared.mjs'

/** Supported combinations. Nuxt 4.7 requires Node.js ^22.22.3 || ^24.15.0. */
const SUPPORTED = [
  // Nuxt 3.15.4 prerendering fails with unstorage 1.17.6, also without Framework
  // Shield; generate is verified with unstorage 1.17.5 (test project only).
  { nuxt: '3.15.4', nodes: ['20.19.1', '22.24.0', '24.24.0'], overrides: { unstorage: '1.17.5' } },
  { nuxt: '3.21.11', nodes: ['20.19.1', '22.24.0', '24.24.0'] },
  { nuxt: '4.7.1', nodes: ['22.24.0', '24.24.0'] },
]
const CLI = 'Use the Framework Shield CLI to audit the build output instead.'
const REJECTED = [
  {
    label: 'Nuxt 3.14.1592',
    nuxt: '3.14.1592',
    node: '22.24.0',
    message: `The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt 3.14.1592. ${CLI}`,
  },
  {
    label: 'Nuxt 5.0.0-alpha.0',
    nuxt: '5.0.0-alpha.0',
    node: '22.24.0',
    // Nuxt 5 builds with the separate nitro package, a release candidate.
    dependencies: { nitro: '3.0.261211-rc' },
    message:
      'The Framework Shield Nuxt module supports Nuxt ^3.15.0 || ^4.0.0, but this is Nuxt ' +
      `5.0.0-alpha.0. Nuxt 5 has not been tested with the module yet. ${CLI}`,
  },
  {
    label: 'Node.js 20.18.3 (Nuxt 3.15.4, whose engines allow it)',
    nuxt: '3.15.4',
    node: '20.18.3',
    overrides: { unstorage: '1.17.5' },
    message: `The Framework Shield Nuxt module requires Node.js ^20.19.0 || >=22.12.0, but this is Node.js 20.18.3. ${CLI}`,
  },
]
const TIMEOUT = 300_000

const CONFIG = `const e = process.env
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  telemetry: false,
  modules: ['@framework-shield/nuxt'],
  routeRules: e.FS_PRERENDER === '1' ? { '/about': { prerender: true } } : {},
  nitro: { noPublicDir: e.FS_NO_PUBLIC === '1' },
  sourcemap: { server: true, client: e.FS_CLIENT_MAPS === '1' },
  frameworkShield: {
    audit: e.FS_NOAUDIT !== '1',
    sourceMaps: 'forbid',
    failOn: (e.FS_FAILON ?? 'critical') as 'critical',
    ...(e.FS_REPORT ? { report: { json: e.FS_REPORT } } : {}),
    ...(e.FS_EACH === '1'
      ? { budgets: { compression: 'none', html: { each: 1 }, script: { each: 1 } } }
      : {}),
  },
})
`

function createProject(work, { nuxt, overrides = {}, dependencies = {} }, packs, suffix = '') {
  const dir = join(work, `nuxt-${nuxt}${suffix}`)
  // Nuxt 4 keeps the application in app/, Nuxt 3 in the root.
  const app = Number(nuxt.split('.')[0]) >= 4 ? join(dir, 'app') : dir
  mkdirSync(join(app, 'pages'), { recursive: true })
  mkdirSync(join(dir, 'public'), { recursive: true })
  const tarballs = {
    '@framework-shield/core': `file:${packs.core.path}`,
    '@framework-shield/nuxt': `file:${packs.nuxt.path}`,
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `compat-nuxt-${nuxt}`,
        private: true,
        type: 'module',
        dependencies: { ...tarballs, nuxt, vue: '3.5.47', ...dependencies },
        pnpm: {
          // The module tarball depends on core@0.1.0: take it from the tarball too.
          overrides: { ...tarballs, ...overrides },
          onlyBuiltDependencies: ['esbuild', '@parcel/watcher'],
        },
      },
      null,
      2,
    ),
  )
  writeFileSync(join(app, 'app.vue'), '<template><NuxtPage /></template>\n')
  writeFileSync(join(app, 'pages', 'index.vue'), '<template><p>home</p></template>\n')
  writeFileSync(join(app, 'pages', 'about.vue'), '<template><p>about</p></template>\n')
  writeFileSync(join(dir, 'public', 'robots.txt'), 'User-agent: *\n')
  writeFileSync(join(dir, 'nuxt.config.ts'), CONFIG)
  install(dir, `Nuxt ${nuxt}`)
  return dir
}

/** Checks that the module and Core are the tarballs, and Nuxt the pinned version. */
function checkResolution(dir, nuxt) {
  const module = realpathSync(join(dir, 'node_modules', '@framework-shield', 'nuxt'))
  const core = realpathSync(
    createRequire(join(module, 'package.json')).resolve('@framework-shield/core/package.json'),
  )
  const nuxtPkg = realpathSync(
    createRequire(join(dir, 'package.json')).resolve('nuxt/package.json'),
  )
  const problems = outsideProject(dir, { module, core, nuxt: nuxtPkg })
  const resolved = JSON.parse(readFileSync(nuxtPkg, 'utf8')).version
  if (resolved !== nuxt) {
    problems.push(`the project resolves Nuxt ${resolved}, expected ${nuxt}`)
  }
  return problems
}

/** The unstorage versions installed in the project, for the record. */
function unstorageVersions(dir) {
  return readdirSync(join(dir, 'node_modules', '.pnpm'))
    .filter((name) => name.startsWith('unstorage@'))
    .map((name) => name.slice('unstorage@'.length).split('_')[0])
    .join(', ')
}

function nuxi(dir, node, args, env = {}) {
  const nuxtPkg = createRequire(join(dir, 'package.json')).resolve('nuxt/package.json')
  const { bin } = JSON.parse(readFileSync(nuxtPkg, 'utf8'))
  const script = join(dirname(nuxtPkg), typeof bin === 'string' ? bin : (bin.nuxi ?? bin.nuxt))
  // Child processes of Nuxt use the same Node.js.
  const path = `${dirname(node)}:${process.env.PATH ?? ''}`
  return run(node, script, args, { cwd: dir, env: { PATH: path, ...env }, timeout: TIMEOUT })
}

/** Files below `dir` whose name ends with `suffix`, recursively. */
function files(dir, suffix) {
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  return entries.flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path, suffix) : name.endsWith(suffix) ? [path] : []
  })
}

/** The value of a measurement in the findings of a report. */
function measurement(report, metric) {
  // Audit findings wrap the analyzer's finding: { analyzerId, finding, severity }.
  for (const { finding } of report?.audit?.findings ?? []) {
    for (const evidence of finding.evidence ?? []) {
      if (evidence.kind === 'measurement' && evidence.metric === metric) {
        return evidence.value
      }
    }
  }
  return 0
}

const SUMMARY = /Framework Shield\n.*Audit: passed/
const AUDIT_FAILED = '[framework-shield] Build failed: The audit found'

const SCENARIOS = {
  'audits the public output, prerendered HTML included, server output excluded': (
    dir,
    node,
    e,
    command,
  ) => {
    const output = nuxi(dir, node, [command], {
      FS_EACH: '1',
      FS_PRERENDER: '1',
      FS_REPORT: 'reports/scope.json',
    })
    e.status(output, 0)
    e.has(output, SUMMARY)
    e.has(output, '[framework-shield] Report written to reports/scope.json')
    const report = readJson(dir, 'reports/scope.json')
    e.ok(report?.schemaVersion === 1 && report.outcome.failBuild === false, 'report not written')
    const publicDir = join(dir, '.output', 'public')
    const html = files(publicDir, '.html').length
    const scripts = files(publicDir, '.js').length
    e.ok(html > 0, 'no prerendered HTML in the public output')
    e.ok(
      measurement(report, 'html-each-violations') === html,
      `HTML violations ${String(measurement(report, 'html-each-violations'))}, public HTML ${String(html)}`,
    )
    e.ok(
      measurement(report, 'script-each-violations') === scripts,
      `script violations ${String(measurement(report, 'script-each-violations'))}, public scripts ${String(scripts)}`,
    )
    e.ok(
      report?.build.artifactCount === files(publicDir, '').length,
      'the report counts other files than the public output',
    )
  },
  'server-only source maps pass with forbid and failOn medium': (dir, node, e, command) => {
    const output = nuxi(dir, node, [command], { FS_FAILON: 'medium' })
    e.status(output, 0)
    if (command === 'build') {
      e.ok(files(join(dir, '.output', 'server'), '.map').length > 0, 'no server source maps')
    }
  },
  'a client source map fails the build, with a failing report': (dir, node, e, command) => {
    const output = nuxi(dir, node, [command], {
      FS_CLIENT_MAPS: '1',
      FS_FAILON: 'medium',
      FS_REPORT: 'reports/fail.json',
    })
    e.status(output, 1)
    e.has(output, AUDIT_FAILED)
    e.ok(readJson(dir, 'reports/fail.json')?.outcome.failBuild === true, 'failing report missing')
  },
  'report inside .output rejected': (dir, node, e, command) => {
    const output = nuxi(dir, node, [command], { FS_REPORT: '.output/r.json' })
    e.status(output, 1)
    e.has(output, 'report.json: ".output/r.json" is inside nitro.output.dir (".output")')
    e.lacks(output, 'Result:')
  },
  'report inside public/ rejected': (dir, node, e, command) => {
    const output = nuxi(dir, node, [command], { FS_REPORT: 'public/r.json' })
    e.status(output, 1)
    e.has(output, 'report.json: "public/r.json" is inside dir.public ("public")')
    e.lacks(output, 'Result:')
  },
  'audit: false skips the audit and keeps the report': (dir, node, e, command) => {
    if (command !== 'build') return 'covered by nuxi build'
    writeFileSync(join(dir, 'reports', 'keep.json'), 'previous')
    const output = nuxi(dir, node, [command], { FS_NOAUDIT: '1', FS_REPORT: 'reports/keep.json' })
    e.status(output, 0)
    e.has(
      output,
      '[framework-shield] Audit skipped: audit is disabled in the Framework Shield options. ' +
        'The JSON report was not updated.',
    )
    e.ok(readFileSync(join(dir, 'reports', 'keep.json'), 'utf8') === 'previous', 'report changed')
  },
  'noPublicDir skips the audit and keeps the report': (dir, node, e, command) => {
    if (command !== 'build') return 'covered by nuxi build'
    writeFileSync(join(dir, 'reports', 'keep.json'), 'previous')
    const output = nuxi(dir, node, [command], { FS_NO_PUBLIC: '1', FS_REPORT: 'reports/keep.json' })
    e.status(output, 0)
    e.has(output, '[framework-shield] Audit skipped: Nitro writes no public directory')
    e.ok(readFileSync(join(dir, 'reports', 'keep.json'), 'utf8') === 'previous', 'report changed')
  },
}

async function main() {
  const results = recorder()
  await withWorkdir(async (work) => {
    const packs = pack(work, 'nuxt')
    printTarballs(packs)

    for (const combination of SUPPORTED) {
      const nodes = combination.nodes.map((version) => [version, nodeBinary(version)])
      const dir = createProject(work, combination, packs)
      const resolution = checkResolution(dir, combination.nuxt)
      console.log(`Nuxt ${combination.nuxt}: unstorage ${unstorageVersions(dir)}`)
      for (const [nodeVersion, node] of nodes) {
        for (const command of ['build', 'generate']) {
          console.log(`Nuxt ${combination.nuxt} on Node.js ${nodeVersion}: nuxi ${command}`)
          results.record('module and Core resolve inside the project', resolution)
          for (const [name, scenario] of Object.entries(SCENARIOS)) {
            mkdirSync(join(dir, 'reports'), { recursive: true })
            const e = expectations()
            let note
            try {
              note = scenario(dir, node, e, command) ?? undefined
            } catch (error) {
              e.failed.push(`threw ${String(error)}`)
            }
            results.record(name, e.failed, note)
          }
        }
      }
    }

    for (const rejected of REJECTED) {
      const node = nodeBinary(rejected.node)
      const dir = createProject(work, rejected, packs, `-node-${rejected.node}`)
      console.log(`${rejected.label} on Node.js ${rejected.node}`)
      results.record(
        'module and Core resolve inside the project',
        checkResolution(dir, rejected.nuxt),
      )
      const e = expectations()
      const output = nuxi(dir, node, ['build'])
      e.status(output, 1)
      e.has(output, rejected.message)
      results.record('rejected with a clear error', e.failed)
    }
  })
  results.summary()
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
