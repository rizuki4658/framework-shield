import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)

function resolveCliBin(): string {
  const packageJsonPath = require.resolve('@framework-shield/cli/package.json')
  const { bin } = require(packageJsonPath) as { bin: Record<string, string> }
  const binPath = bin['framework-shield']
  if (binPath === undefined) {
    throw new Error('@framework-shield/cli does not declare a framework-shield bin')
  }
  return join(dirname(packageJsonPath), binPath)
}

describe('built packages', () => {
  // Public API contract: removing or renaming an export is a breaking change
  // and must be a deliberate update to this list.
  it('exposes the expected runtime exports from the built @framework-shield/core', async () => {
    const core = await import('@framework-shield/core')

    expect(Object.keys(core).sort()).toEqual([
      'ARTIFACT_KINDS',
      'CONFIDENCES',
      'CONFIDENCE_DEFINITIONS',
      'CONFIG_SCHEMA',
      'ConfigValidationError',
      'DEFAULT_CONFIG',
      'DEFAULT_REDACTION_MAX_LENGTH',
      'DIAGNOSTIC_LEVELS',
      'FAIL_ON_VALUES',
      'MEASUREMENT_UNITS',
      'PILLARS',
      'PILLAR_MAX_SEVERITY',
      'REDACTION_MASK',
      'REMEDIATION_SAFETIES',
      'SEVERITIES',
      'SEVERITY_DEFINITIONS',
      'SOURCE_MAP_POLICIES',
      'compareSeverity',
      'createBuildContext',
      'defineConfig',
      'isConfidence',
      'isPillar',
      'isRuleId',
      'isSeverity',
      'isSeverityAllowedFor',
      'isSeverityAtLeast',
      'redact',
      'resolveConfig',
      'validateConfig',
    ])
  })

  it('scans a build output directory with the built createBuildContext', async () => {
    const { createBuildContext } = await import('@framework-shield/core')
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-integration-'))
    try {
      await mkdir(join(root, 'assets'))
      await writeFile(join(root, 'index.html'), '<script src="/assets/app.js"></script>')
      await writeFile(join(root, 'assets', 'app.js'), 'console.log(1)')
      await writeFile(join(root, 'assets', 'app.js.map'), '{}')

      const context = await createBuildContext({ rootDir: root })

      expect(context.artifacts).toEqual([
        { path: 'assets/app.js', kind: 'script', size: 14 },
        { path: 'assets/app.js.map', kind: 'sourcemap', size: 2 },
        { path: 'index.html', kind: 'html', size: 38 },
      ])
      await expect(context.readText('assets/app.js')).resolves.toBe('console.log(1)')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  // Asserts the placeholder behavior until commands land in Phase 7.
  it('runs the framework-shield bin', async () => {
    await expect(execFileAsync(process.execPath, [resolveCliBin()])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('framework-shield:') as unknown,
    })
  })
})
