// The texts of --help.

const EXIT_CODES = `Exit codes:
  0  The audit passed.
  1  The audit failed or is incomplete, or a report could not be written.
  2  Invalid usage, configuration, or directory.
  3  Unexpected error.`

export const HELP = `Usage: framework-shield <command> [options]

Audits the static build output of a web application: framework fingerprints,
source maps, development builds, performance budgets, and metadata comments.

Commands:
  audit <directory>  Audit a build output directory.

Options:
  --help             Show this help.
  --version          Show the version.

Examples:
  framework-shield audit ./dist
  framework-shield audit --help

${EXIT_CODES}
`

export const AUDIT_HELP = `Usage: framework-shield audit <directory> [options]

Audits the files in <directory>, such as ./dist or .output/public, and prints a
summary. Only the files on disk are audited, not pages rendered by a server.

Options:
  --report-json <path>  Write the JSON report to <path>, outside of <directory>.
                        Overrides report.json of the configuration file.
  --report-html <path>  Write the HTML report to <path>, outside of <directory>.
                        Overrides report.html of the configuration file.
  --report-terminal <mode>
                        What to print: summary (default) or detailed, which
                        adds every finding, the bundle sizes, and diagnostics.
                        Overrides report.terminal of the configuration file.
  --config <path>       Read the configuration from <path> (.json or .mjs).
                        Default: framework-shield.config.json or
                        framework-shield.config.mjs in the current directory.
  --help                Show this help.

Examples:
  framework-shield audit ./dist
  framework-shield audit ./dist --report-json ./reports/framework-shield.json
  framework-shield audit ./dist --report-terminal detailed
  framework-shield audit ./dist --report-html ./reports/framework-shield.html
  framework-shield audit ./dist --config ./ci/framework-shield.config.json

${EXIT_CODES}
`
