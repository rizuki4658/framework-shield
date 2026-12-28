// One audit of a build output directory, timed, in its own process so that the
// peak resident set size belongs to this audit alone. Prints one JSON line.
//
//   node tests/benchmark/audit-once.mjs <directory>

import { performance } from 'node:perf_hooks'
import {
  createBuildContext,
  createDefaultAnalyzerRegistry,
  createReport,
  formatJsonReport,
  formatTextSummary,
  resolveConfig,
  runAudit,
} from '@framework-shield/core'

const directory = process.argv[2]
if (directory === undefined) {
  console.error('usage: node audit-once.mjs <directory>')
  process.exit(2)
}

const start = performance.now()
const build = await createBuildContext({ rootDir: directory })
const scanned = performance.now()
const audit = await runAudit({
  registry: createDefaultAnalyzerRegistry(),
  build,
  config: resolveConfig({}),
})
const audited = performance.now()
const report = createReport({ build, audit })
const json = formatJsonReport(report)
formatTextSummary(report)
const end = performance.now()

console.log(
  JSON.stringify({
    files: build.metadata.artifactCount,
    bytes: build.metadata.totalSize,
    status: audit.status,
    findings: audit.findings.length,
    reportBytes: Buffer.byteLength(json),
    scanMs: scanned - start,
    auditMs: audited - scanned,
    reportMs: end - audited,
    totalMs: end - start,
    // KiB, for the whole process: Node.js itself, Core, and the audit.
    maxRssKiB: process.resourceUsage().maxRSS,
  }),
)
