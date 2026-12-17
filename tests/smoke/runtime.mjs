// Runtime smoke test for the built packages that must run on Node.js >=14.18
// (core, cli). Plain JavaScript without Vitest or pnpm, so it can run on any
// supported Node.js version, e.g.:
//
//   pnpm build
//   nvm exec 14 node tests/smoke/runtime.mjs
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
let failed = 0

async function check(name, fn) {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL ${name}`)
    console.log(`     ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log(`Node.js ${process.version}`)

await check('core: import built entry point', async () => {
  await import('@framework-shield/core')
})

await check('core: redact', async () => {
  const { redact } = await import('@framework-shield/core')
  const result = redact('key=secret\u001b 😀😀', { secrets: ['secret'], maxLength: 16 })
  if (result !== 'key=[REDACTED]�…') {
    throw new Error(`unexpected result: ${JSON.stringify(result)}`)
  }
})

await check('core: severity helpers', async () => {
  const { compareSeverity, isRuleId, isSeverityAtLeast } = await import('@framework-shield/core')
  if (compareSeverity('critical', 'low') <= 0 || !isSeverityAtLeast('high', 'medium')) {
    throw new Error('severity ordering is wrong')
  }
  if (!isRuleId('hardening/exposed-source-map') || isRuleId('qualityx')) {
    throw new Error('rule id validation is wrong')
  }
})

await check('core: resolveConfig', async () => {
  const { ConfigValidationError, resolveConfig } = await import('@framework-shield/core')
  const config = resolveConfig({ sourceMaps: 'forbid' })
  if (config.sourceMaps !== 'forbid' || config.failOn !== 'critical' || !Object.isFrozen(config)) {
    throw new Error(`unexpected config: ${JSON.stringify(config)}`)
  }
  try {
    resolveConfig({ sourcemap: false })
    throw new Error('invalid config was accepted')
  } catch (error) {
    if (!(error instanceof ConfigValidationError) || !error.message.includes('"sourceMaps"')) {
      throw error
    }
  }
})

await check('cli: run built bin', () => {
  const packageJsonPath = require.resolve('@framework-shield/cli/package.json')
  const { bin } = require(packageJsonPath)
  const result = spawnSync(
    process.execPath,
    [join(dirname(packageJsonPath), bin['framework-shield'])],
    {
      encoding: 'utf8',
    },
  )
  if (result.error) throw result.error
  // The placeholder CLI exits with 1 and a message. Anything else, such as a
  // SyntaxError from unsupported syntax, is a failure. Updated in Phase 7.
  if (result.status !== 1 || !result.stderr.startsWith('framework-shield:')) {
    throw new Error(`unexpected exit code ${String(result.status)}: ${result.stderr.trim()}`)
  }
})

if (failed > 0) {
  console.log(`${failed} check(s) failed`)
  process.exitCode = 1
}
