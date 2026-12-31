import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Ajv } from 'ajv'
import { describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const formatJson = (value: unknown): string => JSON.stringify(value)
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
      'BUDGET_COMPRESSIONS',
      'CONFIDENCES',
      'CONFIDENCE_DEFINITIONS',
      'CONFIG_SCHEMA',
      'ConfigValidationError',
      'DEFAULT_CONFIG',
      'DEFAULT_REDACTION_MAX_LENGTH',
      'DIAGNOSTIC_LEVELS',
      'FAIL_ON_VALUES',
      'FINGERPRINT_CATALOG',
      'GENERATED_AT_PATTERN',
      'MAX_FINGERPRINT_SNIPPETS',
      'MEASUREMENT_UNITS',
      'OPTIMIZABLE_ARTIFACT_KINDS',
      'PILLARS',
      'PILLAR_MAX_SEVERITY',
      'REDACTION_MASK',
      'REMEDIATION_SAFETIES',
      'REPORT_SCHEMA',
      'REPORT_SCHEMA_V1',
      'REPORT_SCHEMA_VERSION',
      'ReportReadError',
      'ReportWriteError',
      'SEVERITIES',
      'SEVERITY_DEFINITIONS',
      'SOURCE_MAP_POLICIES',
      'compareReports',
      'compareSeverity',
      'createAnalyzerRegistry',
      'createBudgetAnalyzer',
      'createBuildContext',
      'createDefaultAnalyzerRegistry',
      'createDevelopmentArtifactAnalyzer',
      'createDiskWriter',
      'createFingerprintAnalyzer',
      'createFrameworkFingerprintAnalyzer',
      'createMetadataAnalyzer',
      'createReport',
      'createSourceMapAnalyzer',
      'defineConfig',
      'formatHtmlReport',
      'formatJsonReport',
      'formatTerminalReport',
      'formatTextSummary',
      'isConfidence',
      'isPathInside',
      'isPillar',
      'isRuleId',
      'isSamePath',
      'isSeverity',
      'isSeverityAllowedFor',
      'isSeverityAtLeast',
      'measureBundle',
      'measureBundleMetrics',
      'measureReportMetrics',
      'printable',
      'readReport',
      'redact',
      'resolveConfig',
      'runAudit',
      'runOptimization',
      'summarizeFrameworks',
      'validateConfig',
      'writeReportFile',
    ])
  })

  // Public API contract of the Vite plugin.
  it('exposes only frameworkShield from the built @framework-shield/vite', async () => {
    const vite = await import('@framework-shield/vite')

    expect(Object.keys(vite).sort()).toEqual(['frameworkShield'])
    expect(vite.frameworkShield()).toMatchObject({
      name: 'framework-shield',
      apply: 'build',
      enforce: 'post',
    })
  })

  // Public API contract of the Nuxt module: a default export only.
  it('exposes only the default module from the built @framework-shield/nuxt', async () => {
    const nuxt = await import('@framework-shield/nuxt')

    expect(Object.keys(nuxt).sort()).toEqual(['default'])
    expect(typeof nuxt.default).toBe('function')
    expect(await nuxt.default.getMeta?.()).toEqual({
      name: '@framework-shield/nuxt',
      configKey: 'frameworkShield',
    })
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

  it.each([
    ['vue-standalone/output', ['vue']],
    ['vite-spa/output', ['vue']],
    ['nuxt-ssr/output', ['nuxt', 'vue']],
    ['nuxt-ssr/rendered', ['nuxt', 'vue']],
    ['nuxt-generate/output', ['nuxt', 'vue']],
  ])(
    'detects the frameworks of the %s fixture with the built catalog',
    async (root, frameworks) => {
      const {
        createAnalyzerRegistry,
        createBuildContext,
        createFrameworkFingerprintAnalyzer,
        createReport,
        REPORT_SCHEMA,
        resolveConfig,
        runAudit,
        summarizeFrameworks,
      } = await import('@framework-shield/core')
      const build = await createBuildContext({
        rootDir: fileURLToPath(new URL(`../fingerprint/fixtures/${root}`, import.meta.url)),
      })

      const result = await runAudit({
        registry: createAnalyzerRegistry([createFrameworkFingerprintAnalyzer()]),
        build,
        config: resolveConfig(),
      })
      const summary = summarizeFrameworks(result.findings.map((finding) => finding.finding))
      const report = createReport({ build, audit: result })

      expect(result.status).toBe('passed')
      expect(result.analyzers).toMatchObject([
        { analyzerId: 'framework-fingerprint', required: false },
      ])
      expect(summary.map((item) => item.framework)).toEqual(frameworks)
      for (const item of summary) {
        expect(item.version).toMatchObject({ status: 'not-identified' })
      }
      expect(report.outcome.failBuild).toBe(false)
      expect(
        new Ajv({ strict: true }).validate(REPORT_SCHEMA, JSON.parse(formatJson(report))),
      ).toBe(true)
    },
  )

  it.each([
    [
      'hidden',
      'vite-spa-sourcemap',
      ['hardening/source-map-policy', 'hardening/source-map-embedded-source'],
    ],
    [
      'hidden',
      'vite-spa-sourcemap-hidden',
      ['hardening/source-map-present', 'hardening/source-map-embedded-source'],
    ],
    [
      'forbid',
      'vite-spa-sourcemap-inline',
      ['hardening/source-map-policy', 'hardening/source-map-embedded-source'],
    ],
    ['hidden', 'vite-spa', []],
  ] as const)(
    'enforces sourceMaps: %s on the %s fixture with the built analyzer',
    async (sourceMaps, fixture, rules) => {
      const {
        createAnalyzerRegistry,
        createBuildContext,
        createReport,
        createSourceMapAnalyzer,
        REPORT_SCHEMA,
        resolveConfig,
        runAudit,
      } = await import('@framework-shield/core')
      const build = await createBuildContext({
        rootDir: fileURLToPath(
          new URL(`../fingerprint/fixtures/${fixture}/output`, import.meta.url),
        ),
      })
      const result = await runAudit({
        registry: createAnalyzerRegistry([createSourceMapAnalyzer()]),
        build,
        config: resolveConfig({ sourceMaps }),
      })
      const report = createReport({ build, audit: result })

      expect(result.analyzers).toMatchObject([{ analyzerId: 'source-maps', required: true }])
      expect(result.findings.map((finding) => finding.finding.ruleId)).toEqual(rules)
      // Default failOn: 'critical'; medium policy violations do not fail the build.
      expect(report.outcome.failBuild).toBe(false)
      expect(
        new Ajv({ strict: true }).validate(REPORT_SCHEMA, JSON.parse(formatJson(report))),
      ).toBe(true)
    },
  )

  it.each([
    ['vue-standalone-dev', ['hardening/vue-development-build']],
    ['vite-spa-prod-devtools', ['hardening/vue-prod-devtools']],
    ['vite-spa', []],
  ] as const)(
    'audits development artifacts of %s with the built analyzer',
    async (fixture, rules) => {
      const {
        createAnalyzerRegistry,
        createBuildContext,
        createDevelopmentArtifactAnalyzer,
        createReport,
        resolveConfig,
        runAudit,
      } = await import('@framework-shield/core')
      const build = await createBuildContext({
        rootDir: fileURLToPath(
          new URL(`../fingerprint/fixtures/${fixture}/output`, import.meta.url),
        ),
      })
      const result = await runAudit({
        registry: createAnalyzerRegistry([createDevelopmentArtifactAnalyzer()]),
        build,
        config: resolveConfig(),
      })

      expect(result.analyzers).toMatchObject([
        { analyzerId: 'development-artifacts', required: true },
      ])
      expect(result.findings.map((finding) => finding.finding.ruleId)).toEqual(rules)
      expect(createReport({ build, audit: result }).outcome.failBuild).toBe(false)
    },
  )

  it('checks budgets on a fixture with the built analyzer', async () => {
    const {
      createAnalyzerRegistry,
      createBudgetAnalyzer,
      createBuildContext,
      createReport,
      measureBundle,
      REPORT_SCHEMA,
      resolveConfig,
      runAudit,
    } = await import('@framework-shield/core')
    const build = await createBuildContext({
      rootDir: fileURLToPath(new URL('../fingerprint/fixtures/nuxt-ssr/output', import.meta.url)),
    })
    const { categories } = await measureBundle(build, { compression: 'brotli' })
    const total = categories.script.compressed ?? 0
    const result = await runAudit({
      registry: createAnalyzerRegistry([createBudgetAnalyzer()]),
      build,
      config: resolveConfig({
        failOn: 'medium',
        budgets: { compression: 'brotli', script: { total: total - 1 } },
      }),
    })
    const report = createReport({ build, audit: result })

    expect(result.analyzers).toMatchObject([{ analyzerId: 'budgets', required: true }])
    expect(result.findings.map((finding) => finding.finding.ruleId)).toEqual([
      'performance/budget-exceeded',
    ])
    expect(report.outcome.failBuild).toBe(true)
    expect(new Ajv({ strict: true }).validate(REPORT_SCHEMA, JSON.parse(formatJson(report)))).toBe(
      true,
    )
  })

  it('audits metadata comments with the built analyzer', async () => {
    const {
      createAnalyzerRegistry,
      createBuildContext,
      createMetadataAnalyzer,
      createReport,
      resolveConfig,
      runAudit,
    } = await import('@framework-shield/core')
    const build = await createBuildContext({
      rootDir: fileURLToPath(
        new URL('../fingerprint/fixtures/vue-standalone/output', import.meta.url),
      ),
    })
    const result = await runAudit({
      registry: createAnalyzerRegistry([createMetadataAnalyzer()]),
      build,
      config: resolveConfig(),
    })

    expect(result.analyzers).toMatchObject([{ analyzerId: 'metadata', required: false }])
    expect(
      result.findings.map((f) => `${f.finding.ruleId} ${f.finding.location?.file ?? ''}`),
    ).toEqual([
      'hardening/metadata-comment app.js',
      'hardening/metadata-license-comment vue.global.prod.js',
    ])
    expect(createReport({ build, audit: result }).outcome.failBuild).toBe(false)
  })

  it('publishes catalog metadata without detection patterns', async () => {
    const { FINGERPRINT_CATALOG } = await import('@framework-shield/core')

    expect(FINGERPRINT_CATALOG).toHaveLength(16)
    for (const entry of FINGERPRINT_CATALOG) {
      expect(Object.keys(entry)).not.toContain('pattern')
      expect(entry.ruleId).toBe(`fingerprint/${entry.id}`)
    }
  })

  it('runs the built framework-shield bin', async () => {
    const bin = resolveCliBin()
    const version = await execFileAsync(process.execPath, [bin, '--version'])
    expect(version.stdout.trim()).toBe('0.1.0')

    const help = await execFileAsync(process.execPath, [bin, '--help'])
    expect(help.stdout).toContain('Usage: framework-shield <command> [options]')
    expect(help.stdout).toContain('Exit codes:')
  })

  it('audits a build output directory with the built bin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-bin-'))
    try {
      const output = join(root, 'out')
      await mkdir(output)
      await writeFile(join(output, 'app.js'), 'console.log("ok");\n')
      const { stdout } = await execFileAsync(process.execPath, [resolveCliBin(), 'audit', output])
      expect(stdout).toContain('Framework Shield\n')
      expect(stdout).toContain('Result: pass')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('prints the detailed report without color when stdout is not a terminal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-bin-'))
    try {
      const output = join(root, 'out')
      await mkdir(output)
      await writeFile(join(output, 'app.js'), '/* note */\nconsole.log("ok");\n')
      // A pipe is not a terminal: no color, whatever NO_COLOR and FORCE_COLOR say.
      for (const env of [{}, { NO_COLOR: '' }, { FORCE_COLOR: '3' }]) {
        const { stdout } = await execFileAsync(
          process.execPath,
          [resolveCliBin(), 'audit', output, '--report-terminal', 'detailed'],
          { env: { ...process.env, NO_COLOR: undefined, FORCE_COLOR: undefined, ...env } },
        )
        expect(stdout).toContain('\nInformational (1)\n  hardening/metadata-comment  app.js:1:1\n')
        expect(stdout).not.toContain('\u001B')
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reads a configuration file with the built bin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'framework-shield-bin-'))
    try {
      const output = join(root, 'out')
      await mkdir(output)
      await writeFile(join(output, 'app.js'), 'console.log("ok");\n')
      await writeFile(
        join(root, 'framework-shield.config.mjs'),
        'export default { failOn: "high", report: { json: "reports/report.json" } }\n',
      )
      const { stdout } = await execFileAsync(process.execPath, [resolveCliBin(), 'audit', 'out'], {
        cwd: root,
      })
      expect(stdout).toContain('Audit: passed (fail on: high)')
      expect(stdout).toContain('JSON report written to reports/report.json.')
      expect(existsSync(join(root, 'reports', 'report.json'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
