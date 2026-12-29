// Every message the CLI shows on errors, in one place. `{name}` marks a value
// filled in by formatMessage.

export const MESSAGES = {
  // Usage errors, exit code 2. Each is followed by HELP_HINT.
  missingCommand: 'Missing command.',
  unknownCommand: 'Unknown command "{command}".',
  unknownOption: 'Unknown option "{option}".',
  missingValue: 'Option "{option}" requires a value.',
  unexpectedValue: 'Option "{option}" does not take a value.',
  repeatedOption: 'Option "{option}" is given more than once.',
  missingDirectory: 'Missing directory: framework-shield audit <directory>.',
  unexpectedArgument: 'Unexpected argument "{argument}".',
  reportTerminalOption:
    'Option "--report-terminal" must be "summary" or "detailed", received {received}.',
  helpHint: 'Run "framework-shield --help" for usage.',

  // The directory and the report path, exit code 2.
  directoryNotFound: 'Build output directory not found: {directory}.',
  directoryNotDirectory: 'Build output path is not a directory: {directory}.',
  reportInsideDirectory: 'The JSON report path is inside the audited directory.',
  htmlReportInsideDirectory: 'The HTML report path is inside the audited directory.',
  reportSamePath: 'The JSON report and the HTML report have the same path: {path}.',

  // Configuration files, exit code 2. {file} is the file name, or the
  // --config value as given.
  configNotFound: 'Configuration file not found: {file}.',
  configNotFile: 'Configuration path is not a file: {file}.',
  configUnsupported: 'Unsupported configuration file "{file}": use a .json or .mjs file.',
  configAmbiguous:
    'Found both framework-shield.config.json and framework-shield.config.mjs. Keep one, or choose one with --config.',
  configInvalidJson: '{file}: Invalid JSON: {message}.',
  configLoadFailed: '{file}: The configuration file could not be loaded ({name}: {message}).',
  configNoDefault: '{file}: Expected a default export with the configuration object.',
  // {issues} is one `  - path: message` line per issue, as in Core.
  invalidConfig: '{file}: Invalid configuration:\n{issues}',

  // Issues of the `report` option in a configuration file.
  reportNotObject: 'expected an object, received {received}.',
  reportUnknownOption:
    'unknown option "{key}". Valid options: "json", "brotli", "terminal", "html".',
  reportJsonNotString: 'expected a string, received {received}.',
  reportJsonEmpty: 'expected a non-empty path.',
  reportBrotliNotBoolean: 'expected a boolean, received {received}.',
  reportTerminalInvalid: 'expected "summary" or "detailed", received {received}.',

  // Shown before the audit; neither changes the exit code.
  optimizeWarning:
    'optimize is enabled in {file}, but the CLI performs no optimization and does not modify the build output.',
  auditDisabled: 'Audit skipped: audit is disabled in {file}. No report was written.',

  // The reports, shown after the summary. A write failure exits 1.
  reportWritten: 'JSON report written to {path}.',
  reportWriteFailed: 'The JSON report could not be written ({code}).',
  htmlReportWritten: 'HTML report written to {path}.',
  htmlReportWriteFailed: 'The HTML report could not be written ({code}).',
  htmlReportSameFile:
    'The HTML report was not written: it is now the same file as the JSON report.',

  // Unexpected errors, exit code 3. Absolute paths are removed from {message}.
  unexpectedError:
    'Unexpected error ({name}): {message}. This is a bug in Framework Shield; please report it.',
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
