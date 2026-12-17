// Regenerates the fingerprint fixtures from the playground projects:
//
//   pnpm fixtures:update
//
// Each fixture is the production output of one playground, copied as is, with
// a manifest that records the dependency versions, build configuration,
// toolchain, and a SHA-256 hash of every file. Never edit fixtures by hand;
// see docs/fixtures.md.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const fixturesDir = join(repoRoot, 'tests', 'fingerprint', 'fixtures')

// Files that change on every regeneration although nothing else changed,
// with the code responsible. Reviewers can ignore these in fixture diffs.
const NUXT_BUILD_TIMESTAMP = {
  reason: 'Build timestamp (Date.now()) written by Nuxt on every build.',
  source: '@nuxt/nitro-server@4.7.1 dist/index.mjs:453 (buildTimestamp), :502-512 (written)',
}
const NUXT_PRERENDERED_AT = {
  reason: 'payload.prerenderedAt (Date.now()) set for every prerendered page.',
  source: 'nuxt@4.7.1 dist/runtime/server/renderer/app.js:42',
}

const VITE_DEPENDENCIES = [
  ['vue'],
  ['vue', '@vue/runtime-core'],
  ['vue', '@vue/runtime-dom'],
  ['vite'],
  ['vite', 'rolldown'],
  ['@vitejs/plugin-vue'],
]

const NUXT_DEPENDENCIES = [
  ['nuxt'],
  ['vue'],
  ['nuxt', 'vue-router'],
  ['nuxt', '@unhead/vue'],
  ['nuxt', '@nuxt/vite-builder'],
  ['nuxt', '@nuxt/vite-builder', 'vite'],
  ['nuxt', '@nuxt/nitro-server'],
]

/**
 * `dependencies` lists packages whose versions are recorded, as resolution
 * chains from the playground, e.g. ['vue', '@vue/runtime-core'] is the
 * runtime-core that the playground's vue depends on.
 */
const TARGETS = [
  {
    name: 'vue-standalone',
    description: 'Vue 3 global production build loaded with a <script> tag, without a bundler.',
    playground: 'playground/vue',
    script: 'build:fixture',
    output: 'dist',
    config: [
      'playground/vue/build.mjs',
      'playground/vue/src/index.html',
      'playground/vue/src/app.js',
    ],
    notes: [
      'The output is vue/dist/vue.global.prod.js copied unchanged, plus a page that uses it.',
    ],
    dependencies: [['vue']],
  },
  {
    name: 'vite-spa',
    description: 'Vue 3 single-page application built with Vite and @vitejs/plugin-vue.',
    playground: 'playground/vite',
    script: 'build:fixture',
    output: 'dist',
    config: ['playground/vite/vite.config.mjs'],
    notes: ['Default Vite production settings.'],
    dependencies: VITE_DEPENDENCIES,
  },
  {
    name: 'nuxt-ssr',
    description:
      'Nuxt application built for server-side rendering. `output/` is the public build ' +
      'output; `rendered/` holds HTML responses captured from the built server.',
    playground: 'playground/nuxt',
    script: 'build:ssr',
    output: '.output/public',
    render: ['/', '/about'],
    config: ['playground/nuxt/nuxt.config.ts'],
    notes: [
      'Default Nuxt production settings, except `buildId: "fixture"` (Nuxt generates a random ' +
        'UUID otherwise) and disabled devtools and telemetry.',
      'The server bundle (.output/server) is not included: it is not served to browsers.',
    ],
    dependencies: NUXT_DEPENDENCIES,
    volatile: [
      {
        files: ['output/_nuxt/builds/latest.json', 'output/_nuxt/builds/meta/fixture.json'],
        ...NUXT_BUILD_TIMESTAMP,
      },
    ],
  },
  {
    name: 'nuxt-generate',
    description: 'Nuxt application prerendered with `nuxt generate`.',
    playground: 'playground/nuxt',
    script: 'build:generate',
    output: '.output/public',
    config: ['playground/nuxt/nuxt.config.ts'],
    notes: [
      'Same project and settings as nuxt-ssr.',
      'Routes are prerendered by crawling links from /.',
    ],
    dependencies: NUXT_DEPENDENCIES,
    volatile: [
      {
        files: ['output/_nuxt/builds/latest.json', 'output/_nuxt/builds/meta/fixture.json'],
        ...NUXT_BUILD_TIMESTAMP,
      },
      {
        files: [
          'output/200.html',
          'output/404.html',
          'output/_payload.json',
          'output/about/_payload.json',
          'output/about/index.html',
          'output/index.html',
        ],
        ...NUXT_PRERENDERED_AT,
      },
    ],
  },
  // Phase 4 variants: each changes one setting of a default playground, for
  // Production Hardening evidence and measurements. Not part of the
  // fingerprint catalog's evidence matrix.
  {
    name: 'vite-spa-sourcemap',
    description: 'The vite-spa application built with build.sourcemap: true.',
    playground: 'playground/vite',
    script: 'build:fixture:sourcemap',
    output: 'dist-variants/sourcemap',
    config: ['playground/vite/vite.config.mjs', 'playground/vite/vite.config.sourcemap.mjs'],
    notes: [
      'Deviation from vite-spa: build.sourcemap: true (vitejs/vite@v8.4.4 ' +
        'packages/vite/src/node/build.ts:401 defaults it to false).',
    ],
    dependencies: VITE_DEPENDENCIES,
  },
  {
    name: 'vite-spa-sourcemap-hidden',
    description: "The vite-spa application built with build.sourcemap: 'hidden'.",
    playground: 'playground/vite',
    script: 'build:fixture:sourcemap-hidden',
    output: 'dist-variants/sourcemap-hidden',
    config: ['playground/vite/vite.config.mjs', 'playground/vite/vite.config.sourcemap-hidden.mjs'],
    notes: ["Deviation from vite-spa: build.sourcemap: 'hidden'."],
    dependencies: VITE_DEPENDENCIES,
  },
  {
    name: 'vite-spa-sourcemap-inline',
    description: "The vite-spa application built with build.sourcemap: 'inline'.",
    playground: 'playground/vite',
    script: 'build:fixture:sourcemap-inline',
    output: 'dist-variants/sourcemap-inline',
    config: ['playground/vite/vite.config.mjs', 'playground/vite/vite.config.sourcemap-inline.mjs'],
    notes: [
      "Deviation from vite-spa: build.sourcemap: 'inline', which appends the source map to the " +
        'output file as a data URI (vitejs/vite@v8.4.4 packages/vite/src/node/build.ts:173-179).',
    ],
    dependencies: VITE_DEPENDENCIES,
  },
  {
    name: 'vite-spa-prod-devtools',
    description: 'The vite-spa application with Vue devtools enabled in production.',
    playground: 'playground/vite',
    script: 'build:fixture:prod-devtools',
    output: 'dist-variants/prod-devtools',
    config: ['playground/vite/vite.config.prod-devtools.mjs'],
    notes: [
      'Deviation from vite-spa: @vitejs/plugin-vue features.prodDevtools: true ' +
        '(vitejs/vite-plugin-vue@plugin-vue@6.1.1 packages/plugin-vue/src/index.ts:146), which ' +
        'sets the __VUE_PROD_DEVTOOLS__ define (:315-317).',
    ],
    dependencies: VITE_DEPENDENCIES,
  },
  {
    name: 'vue-standalone-dev',
    description: 'The vue-standalone page loading the Vue global development build.',
    playground: 'playground/vue',
    script: 'build:fixture:dev',
    output: 'dist-dev',
    config: [
      'playground/vue/build.mjs',
      'playground/vue/src/index.html',
      'playground/vue/src/app.js',
    ],
    notes: [
      'Deviation from vue-standalone: vue/dist/vue.global.js (development build) instead of ' +
        'vue.global.prod.js; the page references the swapped file name.',
    ],
    dependencies: [['vue']],
  },
]
// Headers that differ on every request and say nothing about the framework.
const VOLATILE_HEADERS = new Set(['date', 'keep-alive', 'connection'])

function compareText(a, b) {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${String(result.status)}`)
  }
}

function output(command, args) {
  return spawnSync(command, args, { encoding: 'utf8' }).stdout.trim()
}

/** Finds an installed package from a directory, the way Node.js resolution walks up. */
function findPackageDir(name, fromDir) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidates = [join(dir, 'node_modules', name)]
    // pnpm places a package's dependencies next to it in the same node_modules.
    if (dir.endsWith(`${sep}node_modules`)) {
      candidates.push(join(dir, name))
    }
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'package.json'))) {
        return realpathSync(candidate)
      }
    }
    if (dirname(dir) === dir) {
      throw new Error(`Cannot find package ${name} from ${fromDir}`)
    }
  }
}

function resolveVersions(playgroundDir, chains) {
  const versions = {}
  for (const chain of chains) {
    let dir = playgroundDir
    for (const name of chain) {
      dir = findPackageDir(name, dir)
    }
    const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    versions[chain.join(' > ')] = version
  }
  return versions
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function listFiles(dir) {
  const files = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(path)
      } else {
        files.push(relative(dir, path).split(sep).join('/'))
      }
    }
  }
  walk(dir)
  return files.sort(compareText)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/** Starts the built Nitro server, captures the given routes, and stops it. */
async function captureRoutes(playgroundDir, routes, targetDir) {
  const port = await freePort()
  const server = spawn(process.execPath, [join(playgroundDir, '.output/server/index.mjs')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: 'inherit',
  })
  const responses = []
  try {
    const base = `http://127.0.0.1:${String(port)}`
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fetch(base)
        break
      } catch (error) {
        if (attempt === 100) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    for (const route of routes) {
      const response = await fetch(base + route)
      const body = await response.text()
      const file = join(targetDir, route === '/' ? '' : route.slice(1), 'index.html')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body)
      const headers = Object.fromEntries(
        [...response.headers]
          .filter(([name]) => !VOLATILE_HEADERS.has(name))
          .sort(([a], [b]) => compareText(a, b)),
      )
      responses.push({
        route,
        file: relative(dirname(targetDir), file).split(sep).join('/'),
        status: response.status,
        headers,
      })
    }
  } finally {
    server.kill()
  }
  return responses
}

async function updateFixture(target, generator) {
  const playgroundDir = join(repoRoot, target.playground)
  const { name: packageName } = JSON.parse(
    readFileSync(join(playgroundDir, 'package.json'), 'utf8'),
  )
  console.log(`\n=== ${target.name}: pnpm --filter ${packageName} run ${target.script}`)
  run('pnpm', ['--filter', packageName, 'run', target.script], {
    cwd: repoRoot,
    env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' },
  })

  const fixtureDir = join(fixturesDir, target.name)
  rmSync(fixtureDir, { recursive: true, force: true })
  mkdirSync(fixtureDir, { recursive: true })
  cpSync(join(playgroundDir, target.output), join(fixtureDir, 'output'), { recursive: true })
  const rendered =
    target.render === undefined
      ? undefined
      : await captureRoutes(playgroundDir, target.render, join(fixtureDir, 'rendered'))

  const manifest = {
    fixture: target.name,
    description: target.description,
    build: {
      playground: target.playground,
      package: packageName,
      command: `pnpm --filter ${packageName} run ${target.script}`,
      output: `${target.playground}/${target.output}`,
      config: target.config,
      notes: target.notes,
    },
    dependencies: resolveVersions(playgroundDir, target.dependencies),
    generator,
    volatile: target.volatile ?? [],
    ...(rendered === undefined ? {} : { rendered }),
    files: listFiles(fixtureDir).map((path) => ({
      path,
      size: readFileSync(join(fixtureDir, path)).length,
      sha256: sha256(join(fixtureDir, path)),
    })),
  }
  const paths = new Set(manifest.files.map((file) => file.path))
  for (const entry of manifest.volatile) {
    for (const file of entry.files) {
      if (!paths.has(file)) {
        throw new Error(`${target.name}: volatile file ${file} does not exist`)
      }
    }
  }
  writeFileSync(join(fixtureDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`=== ${target.name}: ${String(manifest.files.length)} files`)
}

const generator = {
  node: process.version,
  pnpm: output('pnpm', ['--version']),
  platform: `${process.platform}-${process.arch}`,
  lockfileSha256: sha256(join(repoRoot, 'pnpm-lock.yaml')),
}

const only = process.argv.slice(2)
for (const target of TARGETS) {
  if (only.length === 0 || only.includes(target.name)) {
    await updateFixture(target, generator)
  }
}
