// Every message the Nuxt module shows to users, in one place. `{name}` marks a
// value filled in by formatMessage.

import { SUPPORTED_NODE_RANGE, SUPPORTED_NUXT_RANGE } from './support.js'

const PREFIX = '[framework-shield]'
const MODULE = 'The Framework Shield Nuxt module'
const CLI_HINT = 'Use the Framework Shield CLI to audit the build output instead.'

export const MESSAGES = {
  // Thrown when Nuxt sets up the module, for unsupported versions.
  nodeUnsupported: `${MODULE} requires Node.js ${SUPPORTED_NODE_RANGE}, but this is Node.js {version}. ${CLI_HINT}`,
  nuxtUnsupported: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but this is Nuxt {version}. ${CLI_HINT}`,
  nuxtUntested: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but this is Nuxt {version}. Nuxt {major} has not been tested with the module yet. ${CLI_HINT}`,
  nuxtUnreadable: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but the Nuxt version could not be read. ${CLI_HINT}`,
  // Logged through Nitro's logger during `nuxt build` and `nuxt generate`.
  optimizeWarning: `${PREFIX} optimize is enabled, but Framework Shield has no built-in optimizer, so the Nuxt module performs no optimization and does not modify the build output. Custom optimizers run only through Core's runOptimization, which the module does not call.`,
  skippedAuditDisabled: `${PREFIX} Audit skipped: audit is disabled in the Framework Shield options.`,
  skippedNoPublicDir: `${PREFIX} Audit skipped: Nitro writes no public directory (nitro.noPublicDir is true), so there is no public output to audit.`,

  // The build failure, thrown from Nitro's compiled hook.
  buildFailed: `${PREFIX} Build failed: {reasons}`,
  failBuildWithoutReasons: 'the Framework Shield report requires the build to fail.',
  publicDirUnreadable: 'The public output directory "{path}" could not be read ({problem}).',
  reportWriteFailed: 'The JSON report could not be written to "{path}" ({code}).',
  reportNotWritten: 'The JSON report was not written: {reason}',
  htmlReportWriteFailed: 'The HTML report could not be written to "{path}" ({code}).',
  htmlReportNotWritten: 'The HTML report was not written: {reason}',

  // The JSON report, logged through Nitro's logger.
  reportWritten: `${PREFIX} Report written to {path}`,
  /** Appended to a skip message when `report.json` is set. */
  reportNotUpdated: 'The JSON report was not updated.',
  /** Appended to a skip message when `report.html` is set. */
  htmlReportNotUpdated: 'The HTML report was not updated.',

  // Issues of a ConfigValidationError, shown after `report:`, `report.json:`,
  // `report.brotli:`, `report.terminal:`, or `report.html:`; the same as the Vite
  // plugin's.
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

  // Thrown when options are passed in `modules` instead of the config key.
  inlineOptions: `${MODULE} reads its options from the frameworkShield key of nuxt.config, not from module options in modules. Move them to frameworkShield.`,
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
