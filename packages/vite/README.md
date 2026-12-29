# @framework-shield/vite

Vite plugin for [Framework Shield](https://github.com/rizuki4658/framework-shield). It audits the
client output of `vite build` (source map policy, Vue development builds, performance budgets,
metadata comments, and framework fingerprints), fails the build according to your `failOn`, and can
write a JSON report. It never changes the build output.

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

## Installation

```bash
pnpm add -D @framework-shield/vite
```

Requires Node.js `^20.19.0 || >=22.12.0` and Vite 5, 6, 7, or 8. Older projects can audit their build
output with the CLI.

## Quick start

<!-- example-file: vite.config.mjs -->

```js
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [frameworkShield()],
})
```

`vite build` prints a summary after the output is written, and fails when a finding is at or above
`failOn` (default `'critical'`).

## Options

| Option            | Default      | Description                                                                                      |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `audit`           | `true`       | Run the audit.                                                                                   |
| `sourceMaps`      | `'hidden'`   | Source map policy: `'hidden'`, `'forbid'`, or `'allow'`.                                         |
| `failOn`          | `'critical'` | Lowest severity that fails the build, or `'never'`.                                              |
| `rules`           | `{}`         | Rule id to `'off'` or a severity.                                                                |
| `budgets`         | `{}`         | Size limits in bytes per category.                                                               |
| `optimize`        | `false`      | No effect: there is no built-in optimizer. It warns.                                             |
| `report.json`     | not set      | Path of the JSON report, relative to the Vite root. Plugin only.                                 |
| `report.brotli`   | `false`      | Also measure Brotli sizes in the report metrics (slow). On with `budgets.compression: 'brotli'`. |
| `report.terminal` | `'summary'`  | `'detailed'` also prints every finding, the bundle sizes, and diagnostics.                       |
| `report.html`     | not set      | Path of a self-contained HTML report (no scripts), never inside the deployed output.             |

Options are validated when `vite.config` is loaded. The five analyzers use their default `required`
settings; turning a rule `off` drops its findings but does not disable its analyzer.

## Behavior

- **Client output only.** The plugin audits `build.outDir` after Vite has written it. It skips the
  audit, with a log line, for a failed build (the original error is kept), a server or SSR build,
  `build.write: false`, and `audit: false`.
- **Build failure.** When the report fails the build, or the requested JSON report cannot be
  written, the plugin throws `[framework-shield] Build failed: <reasons>` and `vite build` exits
  with code 1.
- **Watch mode.** With `vite build --watch`, a failure is printed as an error instead, so the
  watcher keeps running; every rebuild is audited.
- **JSON report.** Written before the build fails, through a temporary file and a rename. Paths
  inside `build.outDir` or `publicDir` are rejected, because both are deployed. Skipped builds
  neither write nor delete a report.

## Compatibility

Tested with the packed packages and the real Vite CLI:

| Vite   | Node.js          | Status   |
| ------ | ---------------- | -------- |
| 5.4.21 | 20.19.1, 22.24.0 | Tested   |
| 6.4.6  | 20.19.1, 22.24.0 | Tested   |
| 7.3.8  | 20.19.1, 22.24.0 | Tested   |
| 8.4.4  | 20.19.1, 22.24.0 | Tested   |
| 4.5.14 | 20.19.1, 22.24.0 | Rejected |

Other releases of Vite 5 to 8, other Node.js versions, and Windows are not tested.

## Limitations

- With `build.emptyOutDir: false`, leftover files of earlier builds are audited too.
- Several client environments in one build write the same report; the last one wins.
- In watch mode, a failure does not change the exit code.

The complete guide, with recipes and every message explained, is
[docs/vite.md](https://github.com/rizuki4658/framework-shield/blob/main/docs/vite.md).

## License

MIT
