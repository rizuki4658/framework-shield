// Runtime smoke test for the built packages that must run on Node.js >=14.18
// (core, cli). Plain JavaScript without Vitest or pnpm, so it can run on any
// supported Node.js version, e.g.:
//
//   pnpm build
//   nvm exec 14 node tests/smoke/runtime.mjs
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

await check('core: createBuildContext', async () => {
  const { createBuildContext } = await import('@framework-shield/core')
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)')
    writeFileSync(join(root, 'index.html'), '<html></html>')
    const context = await createBuildContext({ rootDir: root })
    const paths = context.artifacts.map((artifact) => `${artifact.path}:${artifact.kind}`)
    if (paths.join(',') !== 'assets/app.js:script,index.html:html') {
      throw new Error(`unexpected artifacts: ${paths.join(',')}`)
    }
    if ((await context.readText('assets/app.js')) !== 'console.log(1)') {
      throw new Error('readText returned unexpected content')
    }
    const rejected = await context.readText('../outside').then(
      () => false,
      () => true,
    )
    if (!rejected) {
      throw new Error('a path outside the build output was readable')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

await check('core: runAudit and createReport', async () => {
  const {
    createAnalyzerRegistry,
    createBuildContext,
    createReport,
    formatJsonReport,
    formatTextSummary,
    resolveConfig,
    runAudit,
  } = await import('@framework-shield/core')
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    writeFileSync(join(root, 'app.js'), 'console.log(1)')
    const rule = {
      id: 'quality/smoke-rule',
      pillar: 'quality',
      title: 'Smoke rule',
      description: 'Smoke test rule.',
      defaultSeverity: 'low',
    }
    const registry = createAnalyzerRegistry([
      {
        id: 'smoke',
        required: true,
        rules: [rule],
        analyze: async ({ build }) => ({
          findings: build.artifacts.map((artifact) => ({
            ruleId: rule.id,
            pillar: 'quality',
            severity: 'critical',
            confidence: 'high',
            message: 'Smoke finding.',
            location: { file: artifact.path },
          })),
        }),
      },
      {
        id: 'broken',
        required: false,
        rules: [{ ...rule, id: 'quality/broken-rule' }],
        analyze: async () => {
          throw new Error('expected failure')
        },
      },
    ])
    const build = await createBuildContext({ rootDir: root })
    const result = await runAudit({ registry, build, config: resolveConfig() })
    const statuses = result.analyzers.map((analyzer) => analyzer.status).join(',')
    const report = createReport({ build, audit: result, generatedAt: '2026-12-17T00:00:00Z' })
    if (
      result.status !== 'failed' ||
      !report.outcome.failBuild ||
      statuses !== 'completed,failed'
    ) {
      throw new Error(`unexpected audit result: ${result.status} ${statuses}`)
    }
    const json = formatJsonReport(report)
    if (json.includes(root) || JSON.parse(json).schemaVersion !== 2) {
      throw new Error('unexpected JSON report')
    }
    if (!formatTextSummary(report).includes('Result: fail')) {
      throw new Error('unexpected text summary')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

await check('core: createFingerprintAnalyzer', async () => {
  const { createFingerprintAnalyzer, resolveConfig } = await import('@framework-shield/core')
  const analyzer = createFingerprintAnalyzer({
    id: 'smoke-fingerprint',
    required: true,
    rules: [
      {
        id: 'fingerprint/smoke',
        pillar: 'fingerprint',
        title: 'Smoke signature',
        description: 'Smoke test rule.',
        defaultSeverity: 'informational',
      },
    ],
    signatures: [
      {
        id: 'smoke-global',
        ruleId: 'fingerprint/smoke',
        description: 'Smoke signature.',
        artifactKinds: ['script'],
        pattern: '__SMOKE__',
        confidence: 'high',
        runtimeRequired: false,
      },
    ],
  })
  const texts = { 'a.js': '__SMOKE__\n__SMOKE__', 'b.js': 'x__SMOKE__' }
  const artifacts = Object.keys(texts).map((path) => ({ path, kind: 'script', size: 0 }))
  const { findings } = await analyzer.analyze({
    build: { artifacts, readText: async (path) => texts[path] },
    config: resolveConfig(),
  })
  const locations = findings[0].evidence
    .map((item) =>
      item.kind === 'snippet' ? `${item.location.file}:${item.location.line}` : item.value,
    )
    .join(',')
  if (findings.length !== 1 || locations !== '2,3,a.js:1,b.js:1,a.js:2') {
    throw new Error(`unexpected evidence: ${locations}`)
  }
})

await check('core: runOptimization with the disk writer', async () => {
  const { createBuildContext, createDiskWriter, resolveConfig, runOptimization } =
    await import('@framework-shield/core')
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    writeFileSync(join(root, 'a.js'), 'a = 1')
    writeFileSync(join(root, 'b.js'), Buffer.from([0x61, 0xff]))
    const build = await createBuildContext({ rootDir: root })
    const result = await runOptimization({
      optimizers: [
        {
          id: 'strip-spaces',
          safety: 'safe',
          artifactKinds: ['script'],
          optimize: async ({ content }) => content.replace(/ /g, ''),
        },
      ],
      build,
      config: resolveConfig({ optimize: true }),
      writer: createDiskWriter(build),
    })
    const files = result.files.map((file) => `${file.path}:${file.write}`).join(',')
    const skipped = result.diagnostics.map((diagnostic) => diagnostic.file).join(',')
    if (result.status !== 'completed' || files !== 'a.js:written' || skipped !== 'b.js') {
      throw new Error(`unexpected result: ${result.status} ${files} ${skipped}`)
    }
    if (readFileSync(join(root, 'a.js'), 'utf8') !== 'a=1' || readdirSync(root).length !== 2) {
      throw new Error('the optimized output on disk is wrong')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

await check('core: framework fingerprint catalog', async () => {
  const {
    FINGERPRINT_CATALOG,
    createAnalyzerRegistry,
    createBuildContext,
    createFrameworkFingerprintAnalyzer,
    resolveConfig,
    runAudit,
    summarizeFrameworks,
  } = await import('@framework-shield/core')
  if (FINGERPRINT_CATALOG.length !== 16 || FINGERPRINT_CATALOG.some((e) => 'pattern' in e)) {
    throw new Error('unexpected FINGERPRINT_CATALOG')
  }
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  for (const [root, expected] of [
    ['vue-standalone/output', 'vue'],
    ['vite-spa/output', 'vue'],
    ['nuxt-ssr/rendered', 'nuxt,vue'],
    ['nuxt-generate/output', 'nuxt,vue'],
  ]) {
    const result = await runAudit({
      registry: createAnalyzerRegistry([createFrameworkFingerprintAnalyzer()]),
      build: await createBuildContext({ rootDir: join(fixtures, root) }),
      config: resolveConfig(),
    })
    const frameworks = summarizeFrameworks(result.findings.map((f) => f.finding))
      .map((item) => item.framework)
      .join(',')
    if (result.status !== 'passed' || frameworks !== expected) {
      throw new Error(`${root}: ${result.status} ${frameworks}`)
    }
  }
})

await check('core: source map analyzer', async () => {
  const {
    createAnalyzerRegistry,
    createBuildContext,
    createSourceMapAnalyzer,
    resolveConfig,
    runAudit,
  } = await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const result = await runAudit({
    registry: createAnalyzerRegistry([createSourceMapAnalyzer()]),
    build: await createBuildContext({
      rootDir: join(fixtures, 'vite-spa-sourcemap-inline/output'),
    }),
    config: resolveConfig({ sourceMaps: 'forbid' }),
  })
  const rules = result.findings.map((f) => f.finding.ruleId).join(',')
  if (rules !== 'hardening/source-map-policy,hardening/source-map-embedded-source') {
    throw new Error(`unexpected findings: ${rules}`)
  }
})

await check('core: development artifact analyzer', async () => {
  const { createBuildContext, createDevelopmentArtifactAnalyzer, resolveConfig } =
    await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const analyzer = createDevelopmentArtifactAnalyzer()
  const results = []
  for (const fixture of ['vue-standalone-dev', 'vite-spa-prod-devtools', 'vite-spa']) {
    const build = await createBuildContext({ rootDir: join(fixtures, fixture, 'output') })
    const { findings } = await analyzer.analyze({ build, config: resolveConfig() })
    results.push(findings.map((f) => f.ruleId).join('+') || 'none')
  }
  if (results.join(',') !== 'hardening/vue-development-build,hardening/vue-prod-devtools,none') {
    throw new Error(`unexpected findings: ${results.join(',')}`)
  }
})

await check('core: measureBundle and budgets', async () => {
  const { createBudgetAnalyzer, createBuildContext, measureBundle, resolveConfig } =
    await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const build = await createBuildContext({ rootDir: join(fixtures, 'vite-spa-sourcemap/output') })
  const sizes = []
  for (const compression of ['none', 'gzip', 'brotli']) {
    const { all } = await measureBundle(build, { compression })
    if (all.artifacts !== 3) {
      throw new Error(`source map counted: ${all.artifacts} artifacts`)
    }
    sizes.push(compression === 'none' ? all.raw : all.compressed)
  }
  if (!(sizes[0] > sizes[1] && sizes[1] > sizes[2])) {
    throw new Error(`unexpected sizes: ${sizes.join(',')}`)
  }
  const analyzer = createBudgetAnalyzer()
  const within = await analyzer.analyze({
    build,
    config: resolveConfig({ budgets: { compression: 'brotli', all: { total: sizes[2] } } }),
  })
  const over = await analyzer.analyze({
    build,
    config: resolveConfig({ budgets: { compression: 'brotli', all: { total: sizes[2] - 1 } } }),
  })
  if (within.findings.length !== 0 || over.findings.length !== 1) {
    throw new Error('unexpected budget findings')
  }
})

await check('core: measureBundleMetrics and report metrics', async () => {
  const { createBuildContext, createReport, formatJsonReport, measureBundleMetrics } =
    await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const build = await createBuildContext({ rootDir: join(fixtures, 'vite-spa-sourcemap/output') })
  const gzipOnly = await measureBundleMetrics(build)
  const withBrotli = await measureBundleMetrics(build, { brotli: true })
  if (
    gzipOnly.all.artifacts !== 3 ||
    'brotli' in gzipOnly.all ||
    'brotliQuality' in gzipOnly.runtime
  ) {
    throw new Error('unexpected metrics without Brotli')
  }
  if (
    withBrotli.all.raw !== gzipOnly.all.raw ||
    withBrotli.all.gzip !== gzipOnly.all.gzip ||
    !(withBrotli.all.brotli > 0 && withBrotli.all.brotli < withBrotli.all.raw) ||
    withBrotli.runtime.brotliQuality !== 11
  ) {
    throw new Error('unexpected metrics with Brotli')
  }
  const json = formatJsonReport(createReport({ build, metrics: withBrotli }))
  const parsed = JSON.parse(json)
  if (
    json.includes(fixtures) ||
    parsed.schemaVersion !== 2 ||
    parsed.metrics.all.raw !== gzipOnly.all.raw
  ) {
    throw new Error('unexpected report metrics')
  }
})

await check('core: formatTerminalReport', async () => {
  const {
    createBuildContext,
    createDefaultAnalyzerRegistry,
    createReport,
    formatTerminalReport,
    formatTextSummary,
    measureBundleMetrics,
    resolveConfig,
    runAudit,
  } = await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const build = await createBuildContext({ rootDir: join(fixtures, 'vite-spa-sourcemap/output') })
  const audit = await runAudit({
    registry: createDefaultAnalyzerRegistry(),
    build,
    config: resolveConfig({ failOn: 'medium' }),
  })
  const report = createReport({ build, audit, metrics: await measureBundleMetrics(build) })
  const plain = formatTerminalReport(report)
  const colored = formatTerminalReport(report, { color: true })
  if (
    !plain.startsWith(formatTextSummary(report)) ||
    !plain.includes('\nMedium (1)\n  hardening/source-map-policy  assets/index-D1eu51MO.js\n') ||
    !plain.includes('\n  script        1  65.0 kB') ||
    plain.includes('\u001B') ||
    plain.includes(fixtures)
  ) {
    throw new Error('unexpected terminal report')
  }
  if (
    !colored.includes('\u001B[33mMedium (1)\u001B[0m') ||
    // eslint-disable-next-line no-control-regex -- matching escape sequences is the purpose
    colored.replace(/\u001B\[[0-9;]*m/g, '') !== plain
  ) {
    throw new Error('unexpected colored terminal report')
  }
})

await check('core: formatHtmlReport', async () => {
  const { createHash } = await import('node:crypto')
  const { createBuildContext, createReport, formatHtmlReport, measureBundleMetrics } =
    await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const build = await createBuildContext({ rootDir: join(fixtures, 'vite-spa-sourcemap/output') })
  const html = formatHtmlReport(createReport({ build, metrics: await measureBundleMetrics(build) }))
  const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'))
  const hash = createHash('sha256').update(css).digest('base64')
  if (
    !html.startsWith('<!doctype html>\n') ||
    !html.includes(`style-src 'sha256-${hash}'`) ||
    !html.includes('<title>Framework Shield report: pass</title>') ||
    /<script/i.test(html) ||
    html.includes(fixtures)
  ) {
    throw new Error('unexpected HTML report')
  }
})

await check('core: exposure and budget compliance', async () => {
  const {
    createBuildContext,
    createDefaultAnalyzerRegistry,
    createReport,
    measureBundleMetrics,
    resolveConfig,
    runAudit,
  } = await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const build = await createBuildContext({ rootDir: join(fixtures, 'nuxt-generate/output') })
  const config = resolveConfig({
    budgets: { compression: 'none', script: { total: 1 }, style: { total: 1000000 } },
  })
  const audit = await runAudit({ registry: createDefaultAnalyzerRegistry(), build, config })
  const report = createReport({ build, audit, metrics: await measureBundleMetrics(build), config })
  const frameworks = report.exposure.frameworks.map((framework) => framework.framework).join(',')
  const statuses = report.budgets.limits.map((limit) => limit.status).join(',')
  if (report.exposure.level !== 'high' || frameworks !== 'nuxt,vue' || report.exposure.partial) {
    throw new Error(`unexpected exposure: ${JSON.stringify(report.exposure)}`)
  }
  if (report.budgets.status !== 'exceeded' || statuses !== 'exceeded,within') {
    throw new Error(`unexpected budgets: ${JSON.stringify(report.budgets)}`)
  }
})

await check('core: readReport and compareReports', async () => {
  const {
    compareReports,
    createBuildContext,
    createDefaultAnalyzerRegistry,
    createReport,
    formatJsonReport,
    measureBundleMetrics,
    readReport,
    ReportReadError,
    resolveConfig,
    runAudit,
  } = await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const reportOf = async (fixture, config) => {
    const build = await createBuildContext({ rootDir: join(fixtures, fixture, 'output') })
    const resolved = resolveConfig(config)
    const audit = await runAudit({
      registry: createDefaultAnalyzerRegistry(),
      build,
      config: resolved,
    })
    const metrics = await measureBundleMetrics(build)
    return formatJsonReport(createReport({ build, audit, metrics, config: resolved }))
  }
  const base = readReport(await reportOf('vite-spa', {}))
  const head = readReport(await reportOf('vite-spa-sourcemap', { failOn: 'medium' }))
  const result = compareReports(base.report, head.report)
  if (
    base.schemaVersion !== 2 ||
    result.outcome.change !== 'now-failing' ||
    result.findings.added.map((group) => group.path).join(',') !==
      'assets/index-[hash].js.map,assets/index-[hash].js' ||
    result.metrics.raw.script.delta !== 43
  ) {
    throw new Error(`unexpected comparison: ${JSON.stringify(result.outcome)}`)
  }
  let code
  try {
    readReport('{"schemaVersion":2,"__proto__":{"polluted":true}}')
  } catch (error) {
    code = error instanceof ReportReadError ? error.code : String(error)
  }
  if (code !== 'invalid-report' || {}.polluted !== undefined) {
    throw new Error(`unexpected readReport error: ${String(code)}`)
  }
})

await check('core: metadata analyzer', async () => {
  const { createBuildContext, createMetadataAnalyzer, resolveConfig } =
    await import('@framework-shield/core')
  const fixtures = fileURLToPath(new URL('../fingerprint/fixtures/', import.meta.url))
  const analyzer = createMetadataAnalyzer()
  const results = []
  for (const fixture of ['vue-standalone/output', 'nuxt-generate/output']) {
    const build = await createBuildContext({ rootDir: join(fixtures, fixture) })
    const { findings } = await analyzer.analyze({ build, config: resolveConfig() })
    results.push(findings.map((f) => f.ruleId).join('+') || 'none')
  }
  const expected = 'hardening/metadata-comment+hardening/metadata-license-comment,none'
  if (results.join(',') !== expected) {
    throw new Error(`unexpected findings: ${results.join(',')}`)
  }
})

await check('core: default analyzer registry', async () => {
  const { createDefaultAnalyzerRegistry } = await import('@framework-shield/core')
  const analyzers = createDefaultAnalyzerRegistry()
    .analyzers.map((a) => `${a.id}:${String(a.required)}`)
    .join(',')
  const expected =
    'framework-fingerprint:false,source-maps:true,development-artifacts:true,budgets:true,metadata:false'
  if (analyzers !== expected) {
    throw new Error(`unexpected analyzers: ${analyzers}`)
  }
})

await check('core: writeReportFile, isPathInside, and isSamePath', async () => {
  const { isPathInside, isSamePath, ReportWriteError, writeReportFile } =
    await import('@framework-shield/core')
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    await writeReportFile(join(root, 'a', 'r.json'), 'one')
    await writeReportFile(join(root, 'a', 'r.json'), 'two')
    if (readFileSync(join(root, 'a', 'r.json'), 'utf8') !== 'two') {
      throw new Error('report not replaced')
    }
    if (readdirSync(join(root, 'a')).join(',') !== 'r.json') {
      throw new Error('temporary file left behind')
    }
    writeFileSync(join(root, 'blocker'), 'x')
    const error = await writeReportFile(join(root, 'blocker', 'r.json'), 'x').catch((e) => e)
    if (!(error instanceof ReportWriteError) || error.message.includes(root)) {
      throw new Error(`unexpected error: ${String(error && error.message)}`)
    }
    symlinkSync(join(root, 'a'), join(root, 'link'))
    const inside = [
      isPathInside(join(root, 'a'), join(root, 'a', 'x.json')),
      isPathInside(join(root, 'a'), join(root, 'a-report', 'x.json')),
      isPathInside(join(root, 'a'), join(root, 'link', 'new', 'x.json')),
    ].join(',')
    if (inside !== 'true,false,true') {
      throw new Error(`unexpected isPathInside results: ${inside}`)
    }
    const same = [
      isSamePath(join(root, 'a', 'r.json'), join(root, 'link', 'r.json')),
      isSamePath(join(root, 'a', 'new', 'r.json'), join(root, 'link', 'new', 'r.json')),
      isSamePath(join(root, 'a', 'r.json'), join(root, 'a', 'r.html')),
    ].join(',')
    if (same !== 'true,true,false') {
      throw new Error(`unexpected isSamePath results: ${same}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function builtCliBin() {
  const packageJsonPath = require.resolve('@framework-shield/cli/package.json')
  const { bin } = require(packageJsonPath)
  return join(dirname(packageJsonPath), bin['framework-shield'])
}

await check('cli: --version and --help on the built bin', () => {
  const bin = builtCliBin()
  const version = spawnSync(process.execPath, [bin, '--version'], { encoding: 'utf8' })
  if (version.error) throw version.error
  if (version.status !== 0 || !/^\d+\.\d+\.\d+\s*$/.test(version.stdout)) {
    throw new Error(`unexpected --version: ${String(version.status)} ${version.stdout.trim()}`)
  }
  const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' })
  if (help.error) throw help.error
  if (help.status !== 0 || !help.stdout.includes('Usage: framework-shield')) {
    throw new Error(`unexpected --help: ${String(help.status)} ${help.stdout.trim()}`)
  }
})

await check('cli: audit a build directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    const output = join(root, 'out')
    mkdirSync(output)
    writeFileSync(join(output, 'app.js'), 'console.log("ok");\n')
    const result = spawnSync(process.execPath, [builtCliBin(), 'audit', output], {
      encoding: 'utf8',
    })
    if (result.error) throw result.error
    if (result.status !== 0 || !result.stdout.includes('Result: pass')) {
      throw new Error(
        `unexpected audit: ${String(result.status)} ${result.stdout.trim()} ${result.stderr.trim()}`,
      )
    }
    const detailed = spawnSync(
      process.execPath,
      [builtCliBin(), 'audit', output, '--report-terminal', 'detailed'],
      { encoding: 'utf8' },
    )
    if (detailed.error) throw detailed.error
    if (
      detailed.status !== 0 ||
      !detailed.stdout.includes('\nBundle without source maps') ||
      detailed.stdout.includes('\u001B')
    ) {
      throw new Error(
        `unexpected detailed audit: ${String(detailed.status)} ${detailed.stderr.trim()}`,
      )
    }
    const html = join(root, 'report.html')
    const withHtml = spawnSync(
      process.execPath,
      [builtCliBin(), 'audit', output, '--report-html', html],
      { encoding: 'utf8' },
    )
    if (withHtml.error) throw withHtml.error
    if (
      withHtml.status !== 0 ||
      !withHtml.stdout.includes('HTML report written to') ||
      !readFileSync(html, 'utf8').startsWith('<!doctype html>\n')
    ) {
      throw new Error(
        `unexpected HTML report: ${String(withHtml.status)} ${withHtml.stderr.trim()}`,
      )
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

await check('cli: configuration files (.json and .mjs)', () => {
  const root = mkdtempSync(join(tmpdir(), 'framework-shield-smoke-'))
  try {
    const output = join(root, 'out')
    mkdirSync(output)
    writeFileSync(join(output, 'app.js'), 'console.log("ok");\n')
    writeFileSync(
      join(root, 'framework-shield.config.mjs'),
      'export default { failOn: "high", report: { json: "report.json" } }\n',
    )
    const mjs = spawnSync(process.execPath, [builtCliBin(), 'audit', 'out'], {
      cwd: root,
      encoding: 'utf8',
    })
    if (mjs.error) throw mjs.error
    if (
      mjs.status !== 0 ||
      !mjs.stdout.includes('fail on: high') ||
      !existsSync(join(root, 'report.json'))
    ) {
      throw new Error(`unexpected .mjs config: ${String(mjs.status)} ${mjs.stderr.trim()}`)
    }
    writeFileSync(join(root, 'bad.json'), '{ "failOn": "bogus" }')
    const json = spawnSync(
      process.execPath,
      [builtCliBin(), 'audit', 'out', '--config', 'bad.json'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    )
    if (json.error) throw json.error
    if (json.status !== 2 || !json.stderr.includes('bad.json: Invalid configuration:')) {
      throw new Error(`unexpected .json config: ${String(json.status)} ${json.stderr.trim()}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

if (failed > 0) {
  console.log(`${failed} check(s) failed`)
  process.exitCode = 1
}
