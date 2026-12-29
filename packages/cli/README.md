# @framework-shield/cli

Command-line interface for [Framework Shield](https://github.com/rizuki4658/framework-shield). It
audits a finished build output directory (source map policy, Vue development builds, performance
budgets, metadata comments, and framework fingerprints), prints the same text summary as the Vite
plugin and the Nuxt module, and can write a JSON report. It never changes the build output.

The guide, with recipes and every message, is [docs/cli.md](https://github.com/rizuki4658/framework-shield/blob/main/docs/cli.md);
a runnable project is [examples/cli](https://github.com/rizuki4658/framework-shield/tree/main/examples/cli).

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

## Installation

```bash
pnpm add -D @framework-shield/cli
```

Requires Node.js `>=14.18.0`. The package is ESM-only.

## Quick start

<!-- example-run: exit=0 -->

```bash
npx framework-shield audit ./dist
npx framework-shield audit ./dist --report-json ./reports/framework-shield.json
```

Pass the directory you deploy: `dist` for Vite, `.output/public` after `nuxi generate`, or the output
folder of any other tool. `audit` scans the files on disk with Core's default analyzers. It prints a
summary and fails when a finding is at or above `failOn` (default `'critical'`). It does not request
URLs, start a browser, or audit pages a server renders at runtime; only the files in the directory
are audited.

## Commands and options

| Command     | Argument                 | Description                            |
| ----------- | ------------------------ | -------------------------------------- |
| `audit`     | `<directory>` (required) | Build output directory to audit.       |
| `--help`    | —                        | Show the main help, or `audit --help`. |
| `--version` | —                        | Print the installed version.           |

`audit` accepts `--report-json <path>`, `--report-html <path>`, `--report-terminal <summary|detailed>`,
and `--config <path>`
(also as `--option=<value>`). `--report-terminal detailed` prints every finding, the bundle sizes,
and diagnostics after the summary, in color only on a terminal without `NO_COLOR`. The report
path must be outside the audited directory, otherwise the command exits `2`; paths are checked with
Core's `isPathInside`, which compares path segments and resolves symlinks.

The CLI only audits. Optimizing the output and a separate `report` command are not part of its
scope: it never writes to the audited directory.

## Configuration file

The CLI reads the shared Framework Shield configuration (`failOn`, `sourceMaps`, `rules`,
`budgets`, `audit`, `optimize`) plus `report.json`, `report.html`, `report.brotli`, and
`report.terminal` from one
file:

- `--config <path>` (`.json` or `.mjs`, relative to the current directory), or otherwise
- `framework-shield.config.json` or `framework-shield.config.mjs` in the current directory. Parent
  folders and the audited directory are not searched. When both files exist, the command exits `2`.

Without a file, Core's defaults apply. Values are applied in this order: defaults, then the file,
then command-line options; `--report-json`, `--report-html`, and `--report-terminal` replace
`report.json`, `report.html`, and `report.terminal`.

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

An `.mjs` file exports the same object as its default export. It is a JavaScript module that the CLI
runs, so only use files you trust; a JSON file runs no code.

- `report.json` is relative to the folder of the configuration file; `--report-json` is relative to
  the current directory.
- `report.brotli: true` also measures Brotli sizes in the report metrics (slow; on anyway when
  `budgets.compression` is `'brotli'`). There is no command-line option for it.
- An invalid file exits `2` and lists every problem.
- `audit: false` skips the audit, writes no report, and exits `0`.
- `optimize: true` prints a warning and changes nothing: the CLI has no optimizer.

## Exit codes

| Code | Meaning                                                              |
| ---- | -------------------------------------------------------------------- |
| `0`  | The report passed (also `--help` and `--version`).                   |
| `1`  | A finding reached `failOn`, or the JSON report could not be written. |
| `2`  | Invalid usage, configuration, directory, or report path.             |
| `3`  | Unexpected error.                                                    |

Error messages remove absolute paths so machine-specific locations do not leak into logs.

## Compatibility

The CLI requires Node.js `>=14.18.0`. The packed CLI is tested on Node.js 14.18.0, 16.20.2,
20.19.1, 22.24.0, and 24.24.0 against 16 build outputs: the fingerprint fixtures, Vite 2.9, 3.2, and
4.5 builds with and without source maps, and a Nuxt 3.14 `generate` output, with exit codes `0`
(default `failOn`) and `1` (`failOn: 'medium'`). It reads only build artifacts, so passing on these
outputs is not a test of other bundler or framework versions. The test runs on macOS and is not part
of CI. See
[docs/compatibility.md](https://github.com/rizuki4658/framework-shield/blob/main/docs/compatibility.md#cli-framework-shieldcli).

## License

MIT
