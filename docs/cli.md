# CLI

`@framework-shield/cli` audits a finished build output directory: source map policy, development
builds of Vue, performance budgets, metadata comments, and framework fingerprints. It reads the files
on disk and never changes them. It runs on Node.js `>=14.18.0` and is tested on Node.js 14.18.0,
16.20.2, 20.19.1, 22.24.0, and 24.24.0 against 16 build outputs ([Compatibility](#compatibility)).

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

Use the CLI when the Vite plugin or the Nuxt module cannot run in the project (Node.js 14–18, Vite
2–4, Nuxt 3.14 or older) or when the build is not made by Vite or Nuxt. It audits the same way as the
adapters and prints the same summary.

Every command on this page is run by the tests (`pnpm test`) with the built CLI in a copy of
[`examples/cli`](../examples/cli), and the configuration files are quoted from it unchanged. The
`dist/` folder of the example is a small static output **written by hand**, not the output of a Vite
or Nuxt build: it keeps the example free of a bundler. Results for real build outputs are in
[Compatibility](#compatibility).

## Installation and quick start

```bash
pnpm add -D @framework-shield/cli
```

The package is ESM-only and has no dependency other than `@framework-shield/core`. Audit a build
output directory:

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist
```

```text
Framework Shield
Audit: passed (fail on: critical)
Findings: 0 (critical 0, high 0, medium 0, low 0, informational 0)
Optimization: not run
Result: pass
```

The directory is the one you deploy: `dist` for Vite, `.output/public` after `nuxi generate`, or the
output folder of any other tool. The command exits `1` when a finding is at or above `failOn`
(default `'critical'`); see [Exit codes](#exit-codes).

## Commands and options

| Command                         | Description                                       |
| ------------------------------- | ------------------------------------------------- |
| `framework-shield audit <dir>`  | Audits the files in `<dir>` and prints a summary. |
| `framework-shield audit --help` | Shows the options of `audit`.                     |
| `framework-shield --help`       | Shows the commands.                               |
| `framework-shield --version`    | Prints the installed version.                     |

Options of `audit`:

| Option                     | Description                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--report-json <path>`     | Writes the JSON report to `<path>`, relative to the current directory. Replaces `report.json` of the configuration file.                                           |
| `--report-terminal <mode>` | `summary` (default) or `detailed`: what to print, see [Detailed terminal report](#detailed-terminal-report). Replaces `report.terminal` of the configuration file. |
| `--report-html <path>`     | Writes the HTML report to `<path>`, relative to the current directory. Replaces `report.html` of the configuration file.                                           |
| `--config <path>`          | Reads the configuration from `<path>` (`.json` or `.mjs`), relative to the current directory, instead of looking for a file.                                       |

Options also accept `--option=<value>`. An option given twice, an unknown option or command, or a
missing value exits `2`. There is no `optimize` or `report` command: the CLI only audits.

## Configuration file

The CLI reads the shared Framework Shield options (`failOn`, `sourceMaps`, `rules`, `budgets`,
`audit`, `optimize`; see [configuration.md](configuration.md)) and `report` from at most one
file:

1. the file given with `--config`, or else
2. `framework-shield.config.json` or `framework-shield.config.mjs` in the **current directory**.
   Parent folders and the audited directory are not searched. When both files exist, the command
   exits `2`: keep one, or choose one with `--config`.

Without a file, Core's defaults apply. Values are applied in this order: defaults, then the file,
then the command line. On the command line, `--report-json`, `--report-html`, and `--report-terminal`
replace `report.json`, `report.html`, and `report.terminal`.

| Option                                     | In the file                                                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `failOn`, `sourceMaps`, `rules`, `budgets` | As in [configuration.md](configuration.md).                                                                                                                    |
| `report.json`                              | Report path, relative to the folder of the configuration file.                                                                                                 |
| `report.brotli`                            | `true` to also measure Brotli sizes in the report metrics (slow). Default `false`; always on when `budgets.compression` is `'brotli'`. No command-line option. |
| `report.terminal`                          | `"summary"` (default) or `"detailed"`: what to print. `--report-terminal` replaces it.                                                                         |
| `report.html`                              | HTML report path, relative to the folder of the configuration file. `--report-html` replaces it.                                                               |
| `audit: false`                             | Skips the audit: see [Audit skipped](#audit-skipped).                                                                                                          |
| `optimize: true`                           | Prints a warning and changes nothing: see [`optimize`](#optimize-has-no-effect).                                                                               |

The whole file is validated before anything is audited. An unknown option, a wrong type, or an
invalid value exits `2` and lists every problem.

### JSON or `.mjs`

A `.json` file is read as JSON (a UTF-8 byte order mark is allowed) and runs no code. A `.mjs` file
is a JavaScript module that the CLI imports with the Node.js running it; its default export is the
configuration object. It can compute values, for example from `process.env`, and it runs with the
same rights as the CLI: only use files you trust. CommonJS (`.js`, `.cjs`) and TypeScript files are
not read.

## Recipes

Each recipe runs in [`examples/cli`](../examples/cli), whose scripts are `audit:basic`, `audit:ci`,
and `audit:config`.

### CI gating with a JSON report

<!-- example-file: ci/framework-shield.config.json -->

```json
{
  "failOn": "medium",
  "sourceMaps": "forbid",
  "report": { "json": "../reports/framework-shield.json" }
}
```

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist --config ./ci/framework-shield.config.json
```

The audit passes and writes `reports/framework-shield.json` next to `ci/`, because `report.json` is
relative to the folder of the file. The summary is followed by
`JSON report written to ../reports/framework-shield.json.`, with the path as written in the file.

With a source map in the output, for example `//# sourceMappingURL=index.js.map` at the end of
`dist/assets/index.js` and the `.map` file next to it, the `hardening/source-map-policy` finding is
medium, so the command prints `Result: fail` and exits `1`. The report is still written, with
`outcome.failBuild: true`. The example tests check both runs on a copy of the example.

A CI job runs the command as a step and keeps the report file as an artifact. The exit code fails the
job; no other output needs to be parsed.

### The configuration file of the current directory

Without `--config`, the file is looked up in the current directory only:

<!-- example-run: cwd=ci; exit=0 -->

```bash
npx framework-shield audit ../dist
```

Run in `ci/`, this reads `ci/framework-shield.config.json`; run in the example folder, the same
command finds no file and uses the defaults.

### Overriding the report path

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist --config ./ci/framework-shield.config.json --report-json ./out/report.json
```

`--report-json` is relative to the current directory and replaces `report.json`: only
`out/report.json` is written. Missing parent folders are created.

### Budgets in an `.mjs` file

<!-- example-file: budget/framework-shield.config.mjs -->

```js
// Fails when the gzip size of the scripts or of the whole output is over
// budget. Budget findings are medium, so failOn must be medium or lower.
export default {
  failOn: 'medium',
  budgets: {
    compression: 'gzip',
    script: { total: 10_000 },
    all: { total: 20_000 },
  },
}
```

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist --config ./budget/framework-shield.config.mjs
```

The example is within budget. When a script of about 30 kB that gzip cannot shrink is added, the
audit reports medium budget findings and exits `1`. Budgets are described in
[budgets.md](budgets.md).

### Legacy projects

The adapters require Node.js `^20.19.0 || >=22.12.0`, Vite 5 or later, and Nuxt 3.15 or later.
Projects outside that range build as usual and audit the output with the CLI, for example
`npx framework-shield audit ./dist` after `vite build`, or
`npx framework-shield audit .output/public` after `nuxi generate`. The CLI itself runs on Node.js
14.18 or later. The legacy outputs that were actually audited are those of Vite 2.9.18, 3.2.11, and
4.5.14 and Nuxt 3.14.1592 `generate` ([Compatibility](#compatibility)); other versions are not
tested.

## Behavior

### What is audited

Every file below the directory, with Core's five default analyzers: framework fingerprints, source
maps, development artifacts (Vue development builds and production devtools), performance budgets,
and metadata comments. The same analyzers run in the Vite plugin and the Nuxt module.

The audit only reads the filesystem. It does not request URLs, start a browser, or run the server:
pages rendered by a server at request time (SSR) are not audited, only the files in the directory.
After `nuxi build`, `.output/public` holds the client assets but not the server-rendered HTML.

### Exit codes

| Code | Meaning                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------- |
| `0`  | The report passed, the audit was skipped with `audit: false`, or `--help`/`--version` ran.            |
| `1`  | The audit failed (a finding at or above `failOn`) or is incomplete, or a report could not be written. |
| `2`  | Invalid usage, configuration file, directory, or report path.                                         |
| `3`  | Unexpected error: a bug in Framework Shield.                                                          |

`report.outcome.failBuild` decides between `0` and `1`; the reasons are listed below `Result: fail`
in the summary and in `outcome.reasons` of the JSON report.

### JSON report

The report is written only with `--report-json` or `report.json`. It is `formatJsonReport` of
[report schema v2](reporting.md), the same as the adapters write, with the [metrics](reporting.md#metrics)
of the audited directory: raw and gzip sizes per category, and Brotli sizes with `report.brotli` or
`budgets.compression: 'brotli'`.

| Rule          | Behavior                                                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Location      | Must be outside the audited directory, otherwise the command exits `2` before auditing. Checked with Core's `isPathInside`: by path segments (`dist-report/` next to `dist/` is allowed), with symlinks resolved. |
| Writing       | Parent folders are created. The report is written to a temporary file and renamed, so the file is either the previous report or the complete new one.                                                             |
| Order         | After the summary, also when the audit fails.                                                                                                                                                                     |
| Write failure | Exits `1` with the error code (`EACCES`, `ENOSPC`, …). The audit result in the summary is not changed.                                                                                                            |
| Message       | `JSON report written to {path}.`, with the path as given on the command line or in the file.                                                                                                                      |

<!-- example-run: exit=2 -->

```bash
npx framework-shield audit ./dist --report-json ./dist/report.json
```

### HTML report

`--report-html <path>`, or `report.html` in the configuration file, writes `formatHtmlReport`: a
self-contained page for a browser or a CI artifact ([HTML report](reporting.md#html-report)).

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist --report-html ./reports/framework-shield.html
```

| Rule      | Behavior                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| Location  | Outside the audited directory, checked like the JSON report: the command exits `2` before auditing otherwise. |
| Same file | The JSON and HTML reports must be different files, also through a symlink, otherwise the command exits `2`.   |
| Order     | After the summary and the JSON report; one failing does not stop the other.                                   |
| Failure   | Exits `1` with the error code. The audit result does not change.                                              |
| Message   | `HTML report written to {path}.`, with the path as given.                                                     |

### Detailed terminal report

`--report-terminal detailed`, or `report.terminal: "detailed"`, prints `formatTerminalReport` instead
of the summary: the same summary first, then every finding by severity, the bundle sizes, and the
diagnostics ([detailed terminal report](reporting.md#detailed-terminal-report)).

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist --report-terminal detailed
```

| Rule      | Behavior                                                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Colors    | Only when stdout is a terminal and `NO_COLOR` is not set or empty; `FORCE_COLOR` is not read. Only the severity headings and `pass` or `fail`. |
| Pipes, CI | No color. The text is the same as with color, without the escape sequences.                                                                    |
| Exit code | The same as with the summary: the report decides.                                                                                              |
| Summary   | `--report-terminal summary` (the default) prints the summary of five or more lines, never in color.                                            |

### Audit skipped

`audit: false` in the configuration file skips the audit: no analyzer runs, no report is written, and
the command exits `0`. The directory and the report path are still checked first, so a missing
directory still exits `2`.

### Messages and paths

The summary goes to stdout; errors and warnings go to stderr with the prefix `framework-shield: `.
Absolute paths in messages are replaced with `<path>`, so machine-specific locations do not end up in
CI logs. Paths given as relative stay as they were typed.

## Troubleshooting

Every message the CLI shows, exactly as it is defined. `{name}` stands for a value: an option, a
file name as given, an error code, or a message from Node.js. On stderr each message is printed
after `framework-shield: `, and a usage error (exit `2`) is followed by a second line,
`framework-shield: Run "framework-shield --help" for usage.`

### Usage errors

Exit `2`. Check the command against `framework-shield audit --help`.

```text
Missing command.
```

```text
Unknown command "{command}".
```

```text
Unknown option "{option}".
```

```text
Option "{option}" requires a value.
```

```text
Option "{option}" does not take a value.
```

```text
Option "{option}" is given more than once.
```

```text
Missing directory: framework-shield audit <directory>.
```

```text
Unexpected argument "{argument}".
```

```text
Option "--report-terminal" must be "summary" or "detailed", received {received}.
```

Printed after each usage error:

```text
Run "framework-shield --help" for usage.
```

### Directory and report path

Exit `2`. `{directory}` is the argument as typed.

```text
Build output directory not found: {directory}.
```

```text
Build output path is not a directory: {directory}.
```

Build first, and pass the folder that contains the output files.

```text
The JSON report path is inside the audited directory.
```

The report would be deployed with the output and audited next time. Write it outside, for example to
`reports/`. Symlinks are resolved: a link into the directory is rejected too.

```text
The HTML report path is inside the audited directory.
```

The same for `--report-html` and `report.html`.

```text
The JSON report and the HTML report have the same path: {path}.
```

Give each report its own file, for example `reports/fs.json` and `reports/fs.html`.

### Configuration file

Exit `2`. `{file}` is the file name, or the `--config` value as given.

```text
Configuration file not found: {file}.
```

```text
Configuration path is not a file: {file}.
```

```text
Unsupported configuration file "{file}": use a .json or .mjs file.
```

```text
Found both framework-shield.config.json and framework-shield.config.mjs. Keep one, or choose one with --config.
```

```text
{file}: Invalid JSON: {message}.
```

```text
{file}: The configuration file could not be loaded ({name}: {message}).
```

The `.mjs` module threw while it was imported, or could not be imported.

```text
{file}: Expected a default export with the configuration object.
```

Use `export default { … }`.

```text
{file}: Invalid configuration:
{issues}
```

`{issues}` has one line per problem, `  - path: message`, with Core's messages (see
[configuration.md](configuration.md#validation)) and these for `report`:

```text
expected an object, received {received}.
```

```text
unknown option "{key}". Valid options: "json", "brotli", "terminal", "html".
```

```text
expected a string, received {received}.
```

```text
expected a non-empty path.
```

```text
expected a boolean, received {received}.
```

```text
expected "summary" or "detailed", received {received}.
```

Set `report` to an object with only `json` and `html`, non-empty paths, `brotli`, a boolean, and
`terminal`,
`"summary"` or `"detailed"`: `"report": { "json": "reports/fs.json", "terminal": "detailed", "html": "reports/fs.html" }`.

### `optimize` has no effect

```text
optimize is enabled in {file}, but the CLI performs no optimization and does not modify the build output.
```

A warning on stderr; the audit runs as usual and the exit code does not change. The CLI has no
optimizer and never writes to the audited directory. Remove `optimize: true`.

### Audit skipped

```text
Audit skipped: audit is disabled in {file}. No report was written.
```

On stdout, exit `0`. Remove `audit: false` to audit.

### JSON and HTML reports

```text
JSON report written to {path}.
```

On stdout, after the summary.

```text
The JSON report could not be written ({code}).
```

Exit `1`. `{code}` is the file system error code, such as `EACCES` or `ENOSPC`. Check that the
folder of the report is writable.

```text
HTML report written to {path}.
```

On stdout, after the JSON report message.

```text
The HTML report could not be written ({code}).
```

Exit `1`, like the JSON report. A JSON report that could be written is kept.

```text
The HTML report was not written: it is now the same file as the JSON report.
```

Exit `1`. The paths were checked before the audit, and again right before the HTML report is
written: a symlink changed in between, so both paths now lead to the same file. The HTML report is not
written, and the JSON report stays as it was. Give the reports different files.

### Unexpected error

```text
Unexpected error ({name}): {message}. This is a bug in Framework Shield; please report it.
```

Exit `3`. Please open an issue with the command and this message; absolute paths are already removed
from it.

## Compatibility

| Aspect                  | Tested                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js running the CLI | 14.18.0 (x64), 16.20.2, 20.19.1, 22.24.0, 24.24.0 on macOS                                                                                                       |
| Audited outputs         | 16: the 9 fingerprint fixtures (Vite 8.4.4, Nuxt 4, Vue standalone), Vite 2.9.18, 3.2.11, and 4.5.14 with and without source maps, and Nuxt 3.14.1592 `generate` |
| Exit codes              | `0` with the default `failOn` for all 16; `1` with `failOn: 'medium'` for the 7 with a medium finding                                                            |

`pnpm test:compat:cli` runs the packed CLI and Core; details and what it does not claim are in
[compatibility.md](compatibility.md#cli-framework-shieldcli). Passing there means the CLI handles those
outputs; it is not a test of other Vite or Nuxt versions, whose outputs may contain artifacts the
analyzers have not seen.

## Limitations

- Only files on disk are audited: no HTTP crawling, no browser inspection, and no audit of pages a
  server renders at runtime.
- The CLI never optimizes; `optimize: true` only prints a warning. There is no `report` command.
- The configuration file is looked up in the current directory only, not in parent folders.
- `.mjs` configuration files run code; CommonJS and TypeScript configuration files are not read.
- The report path checks cover symlinks that exist when the check runs; a symlink created between the
  check and the write is not detected.
- Not tested: Windows, Node.js 18, and versions of Vite and Nuxt other than those in
  [Compatibility](#compatibility). The compatibility test is not part of CI.
