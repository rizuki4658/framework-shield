import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { Ajv } from 'ajv'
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
      'GENERATED_AT_PATTERN',
      'MAX_FINGERPRINT_SNIPPETS',
      'MEASUREMENT_UNITS',
      'OPTIMIZABLE_ARTIFACT_KINDS',
      'PILLARS',
      'PILLAR_MAX_SEVERITY',
      'REDACTION_MASK',
      'REMEDIATION_SAFETIES',
      'REPORT_SCHEMA',
      'REPORT_SCHEMA_VERSION',
      'SEVERITIES',
      'SEVERITY_DEFINITIONS',
      'SOURCE_MAP_POLICIES',
      'compareSeverity',
      'createAnalyzerRegistry',
      'createBuildContext',
      'createDiskWriter',
      'createFingerprintAnalyzer',
      'createReport',
      'defineConfig',
      'formatJsonReport',
      'formatTextSummary',
      'isConfidence',
      'isPillar',
      'isRuleId',
      'isSeverity',
      'isSeverityAllowedFor',
      'isSeverityAtLeast',
      'redact',
      'resolveConfig',
      'runAudit',
      'runOptimization',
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

  it('runs an audit end to end with the built packages', async () => {
    const {
      createAnalyzerRegistry,
      createBuildContext,
      createReport,
      formatJsonReport,
      formatTextSummary,
      REPORT_SCHEMA,
      resolveConfig,
      runAudit,
    } = await import('@framework-shield/core')
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-integration-'))
    try {
      await writeFile(join(root, 'app.js'), 'console.log(1)\n//# sourceMappingURL=app.js.map')
      await writeFile(join(root, 'app.js.map'), '{}')

      const registry = createAnalyzerRegistry([
        {
          id: 'source-maps',
          required: true,
          rules: [
            {
              id: 'hardening/exposed-source-map',
              pillar: 'hardening',
              title: 'Exposed source map',
              description: 'A source map is referenced by production JavaScript.',
              defaultSeverity: 'high',
            },
          ],
          async analyze({ build }) {
            const scripts = build.artifacts.filter((artifact) => artifact.kind === 'script')
            const referencing: string[] = []
            for (const script of scripts) {
              if ((await build.readText(script.path)).includes('sourceMappingURL=')) {
                referencing.push(script.path)
              }
            }
            return {
              findings: referencing.map((path) => ({
                ruleId: 'hardening/exposed-source-map' as const,
                pillar: 'hardening' as const,
                severity: 'high' as const,
                confidence: 'high' as const,
                message: 'A source map is referenced by production JavaScript.',
                location: { file: path },
              })),
            }
          },
        },
      ])

      const build = await createBuildContext({ rootDir: root })
      const result = await runAudit({
        registry,
        build,
        config: resolveConfig({ failOn: 'high', rules: { 'quality/cli-only-rule': 'off' } }),
      })

      expect(result.status).toBe('failed')
      expect(result.findings.map((finding) => finding.finding.location?.file)).toEqual(['app.js'])
      expect(result.unknownRuleIds).toEqual(['quality/cli-only-rule'])

      const report = createReport({ build, audit: result })
      const json = formatJsonReport(report)
      expect(report.outcome.failBuild).toBe(true)
      expect(new Ajv({ strict: true }).validate(REPORT_SCHEMA, JSON.parse(json))).toBe(true)
      expect(json).not.toContain(root)
      expect(formatTextSummary(report)).toContain('Result: fail')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('detects fingerprint signatures with the built packages', async () => {
    const {
      createAnalyzerRegistry,
      createBuildContext,
      createFingerprintAnalyzer,
      resolveConfig,
      runAudit,
    } = await import('@framework-shield/core')
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-integration-'))
    try {
      await mkdir(join(root, 'assets'))
      await writeFile(join(root, 'assets', 'a.js'), 'init();\nwindow.__TEST__=1;__TEST__')
      await writeFile(join(root, 'assets', 'b.js'), '__TEST__')
      await writeFile(join(root, 'index.html'), '__TEST__')

      const analyzer = createFingerprintAnalyzer({
        id: 'test-fingerprint',
        required: false,
        rules: [
          {
            id: 'fingerprint/test-runtime',
            pillar: 'fingerprint',
            title: 'Test runtime signature',
            description: 'The test runtime is identifiable in the bundle.',
            defaultSeverity: 'informational',
          },
        ],
        signatures: [
          {
            id: 'test-global',
            ruleId: 'fingerprint/test-runtime',
            description: 'The test runtime global is present.',
            artifactKinds: ['script'],
            pattern: '__TEST__',
            confidence: 'high',
            runtimeRequired: true,
          },
        ],
      })
      const result = await runAudit({
        registry: createAnalyzerRegistry([analyzer]),
        build: await createBuildContext({ rootDir: root }),
        config: resolveConfig(),
      })

      expect(result.status).toBe('passed')
      expect(result.findings.map((finding) => finding.finding.evidence)).toEqual([
        [
          { kind: 'measurement', metric: 'files', value: 2, unit: 'count' },
          { kind: 'measurement', metric: 'occurrences', value: 3, unit: 'count' },
          {
            kind: 'snippet',
            text: 'init();\nwindow.__TEST__=1;__TEST__',
            location: { file: 'assets/a.js', line: 2, column: 8 },
          },
          {
            kind: 'snippet',
            text: '__TEST__',
            location: { file: 'assets/b.js', line: 1, column: 1 },
          },
          {
            kind: 'snippet',
            text: 'init();\nwindow.__TEST__=1;__TEST__',
            location: { file: 'assets/a.js', line: 2, column: 19 },
          },
        ],
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('optimizes and then audits the final output with the built packages', async () => {
    const {
      createAnalyzerRegistry,
      createBuildContext,
      createDiskWriter,
      resolveConfig,
      runAudit,
      runOptimization,
    } = await import('@framework-shield/core')
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-integration-'))
    try {
      await mkdir(join(root, 'assets'))
      await writeFile(join(root, 'assets', 'a.js'), 'console.log( 1 )')
      await writeFile(join(root, 'assets', 'pinned.js'), 'console.log( 2 )')
      await writeFile(
        join(root, 'index.html'),
        '<script src="/assets/pinned.js" integrity="sha384-x"></script>',
      )
      const config = resolveConfig({ optimize: true })
      const build = await createBuildContext({ rootDir: root })

      const optimization = await runOptimization({
        optimizers: [
          {
            id: 'strip-spaces',
            safety: 'safe',
            artifactKinds: ['script'],
            optimize: ({ content }) => Promise.resolve(content.replace(/ /g, '')),
          },
        ],
        build,
        config,
        writer: createDiskWriter(build),
      })

      expect(optimization.status).toBe('completed')
      expect(optimization.files).toEqual([
        { path: 'assets/a.js', originalSize: 16, optimizedSize: 14, write: 'written' },
      ])
      expect(optimization.diagnostics.map((diagnostic) => diagnostic.file)).toEqual([
        'assets/pinned.js',
      ])

      // The audit runs on a fresh context of the output that will be deployed.
      const finalBuild = await createBuildContext({ rootDir: root })
      const seen: string[] = []
      await runAudit({
        registry: createAnalyzerRegistry([
          {
            id: 'reader',
            required: true,
            rules: [
              {
                id: 'quality/reader',
                pillar: 'quality',
                title: 'Reader',
                description: 'Reads the final output.',
                defaultSeverity: 'informational',
              },
            ],
            async analyze({ build: context }) {
              seen.push(await context.readText('assets/a.js'))
              return { findings: [] }
            },
          },
        ]),
        build: finalBuild,
        config,
      })
      expect(seen).toEqual(['console.log(1)'])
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
