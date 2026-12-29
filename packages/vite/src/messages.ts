// Every message the Vite plugin shows to users, in one place. `{name}` marks a
// value filled in by formatMessage. docs/vite.md quotes each one under
// Troubleshooting, and a test keeps both in sync.

import { SUPPORTED_NODE_RANGE, SUPPORTED_VITE_MAJORS } from './support.js'

const PREFIX = '[framework-shield]'
const PLUGIN = 'The Framework Shield Vite plugin'
const CLI_HINT = 'Use the Framework Shield CLI to audit the build output instead.'
const SUPPORTED_VITE = `Vite ${SUPPORTED_VITE_MAJORS.join(', ')}`

export const MESSAGES = {
  // Thrown by frameworkShield() for unsupported versions.
  nodeUnsupported: `${PLUGIN} requires Node.js ${SUPPORTED_NODE_RANGE}, but this is Node.js {version}. ${CLI_HINT}`,
  viteUnsupported: `${PLUGIN} supports ${SUPPORTED_VITE}, but this is Vite {version}. ${CLI_HINT}`,
  viteUntested: `${PLUGIN} supports ${SUPPORTED_VITE}, but this is Vite {version}. Vite {major} has not been tested with the plugin yet. ${CLI_HINT}`,
  viteUnreadable: `${PLUGIN} supports ${SUPPORTED_VITE}, but the Vite version "{version}" could not be read. ${CLI_HINT}`,

  // Issues of a ConfigValidationError, shown after `report:`, `report.json:`,
  // `report.brotli:`, `report.terminal:`, or `report.html:`.
  reportNotObject: 'expected an object, received {received}.',
  reportUnknownOption:
    'unknown option "{key}". Valid options: "json", "brotli", "terminal", "html".',
  reportJsonNotString: 'expected a string, received {received}.',
  reportBrotliNotBoolean: 'expected a boolean, received {received}.',
  reportTerminalInvalid: 'expected "summary" or "detailed", received {received}.',
  reportSamePath:
    'report.json and report.html are the same file "{path}". Choose two different paths.',
  reportJsonEmpty: 'expected a non-empty path.',
  reportInsideDeployed:
    '"{path}" is inside {option} ("{dir}"), which is deployed. Choose a path outside of it.',

  // Logged through Vite's logger.
  optimizeWarning: `${PREFIX} optimize is enabled, but Framework Shield has no built-in optimizer, so it performs no built-in optimization. The build output is not modified by this option.`,
  skippedBuildError: `${PREFIX} Audit skipped: the build failed, so its output is not audited and the build error is kept.`,
  skippedServerEnvironment: `${PREFIX} Audit skipped: this is a "{consumer}" build; only the client output is audited.`,
  skippedSsr: `${PREFIX} Audit skipped: this is a server (SSR) build; only the client output is audited.`,
  skippedNoWrite: `${PREFIX} Audit skipped: build.write is false, so no output was written to disk.`,
  skippedAuditDisabled: `${PREFIX} Audit skipped: audit is disabled in the Framework Shield options.`,
  /** Appended to a skip message when `report.json` is set. */
  reportNotUpdated: 'The JSON report was not updated.',
  /** Appended to a skip message when `report.html` is set. */
  htmlReportNotUpdated: 'The HTML report was not updated.',
  reportWritten: `${PREFIX} Report written to {path}`,

  // The build failure: thrown, or logged as an error in watch mode.
  buildFailed: `${PREFIX} Build failed: {reasons}`,
  failBuildWithoutReasons: 'the Framework Shield report requires the build to fail.',
  reportWriteFailed: 'The JSON report could not be written to "{path}" ({code}).',
  reportNotWritten: 'The JSON report was not written: {reason}',
  htmlReportWriteFailed: 'The HTML report could not be written to "{path}" ({code}).',
  htmlReportNotWritten: 'The HTML report was not written: {reason}',
} as const

/** Fills in the `{name}` values of a message. */
export function formatMessage(
  template: string,
  values: Readonly<Record<string, string>> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name]
    if (value === undefined) {
      throw new Error(`Missing message value "${name}"`)
    }
    return value
  })
}
