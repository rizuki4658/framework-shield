# @framework-shield/nuxt

Nuxt module for [Framework Shield](https://github.com/rizuki4658/framework-shield). It audits the
final public output of `nuxi build` and `nuxi generate` (source map policy, Vue development builds,
performance budgets, metadata comments, and framework fingerprints), fails the build according to your
`failOn`, and can write a JSON report. It never changes the build output.

> **Not published to npm yet.** Framework Shield is currently available for local development and
> testing only.

## Installation

```bash
pnpm add -D @framework-shield/nuxt
```

Requires Node.js `^20.19.0 || >=22.12.0` and Nuxt 3.15+ or 4, within Nuxt's own Node.js range.
Older projects can audit their build output with the CLI.

## Quick start

<!-- example-build: exit=0; check=summary -->

```ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@framework-shield/nuxt'],
})
```

`nuxi build` and `nuxi generate` print a summary once the public output is complete, and fail when a
finding is at or above `failOn` (default `'critical'`). The module does nothing in `nuxi dev`.

## Options

Under the `frameworkShield` key of `nuxt.config` (`frameworkShield: false` disables the module):

| Option            | Default      | Description                                                                                      |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `audit`           | `true`       | Run the audit.                                                                                   |
| `sourceMaps`      | `'hidden'`   | Source map policy: `'hidden'`, `'forbid'`, or `'allow'`.                                         |
| `failOn`          | `'critical'` | Lowest severity that fails the build, or `'never'`.                                              |
| `rules`           | `{}`         | Rule id to `'off'` or a severity.                                                                |
| `budgets`         | `{}`         | Size limits in bytes per category.                                                               |
| `optimize`        | `false`      | No effect: there is no built-in optimizer. It warns.                                             |
| `report.json`     | not set      | Path of the JSON report, relative to the Nuxt root. Module only.                                 |
| `report.brotli`   | `false`      | Also measure Brotli sizes in the report metrics (slow). On with `budgets.compression: 'brotli'`. |
| `report.terminal` | `'summary'`  | `'detailed'` also prints every finding, the bundle sizes, and diagnostics.                       |
| `report.html`     | not set      | Path of a self-contained HTML report (no scripts), never inside the deployed output.             |

Options are validated when Nuxt sets the module up. Options passed in `modules` are rejected. The five
analyzers use their default `required` settings; turning a rule `off` drops its findings but does not
disable its analyzer.

## Behavior

- **What is audited.** The final public output of Nitro (`nitro.options.output.publicDir`,
  `.output/public` by default): client JavaScript and CSS, `public/` files, prerendered HTML, and
  compressed variants. Not audited: `.output/server`, `.nuxt/dist/client`, and HTML rendered at
  runtime.
- **When.** At Nitro's `compiled` hook, once the public output is complete; Nitro prerenders before
  it copies the public assets, so earlier hooks see an incomplete output.
- **Skipped.** Nothing is registered in `nuxi dev`, `nuxi prepare`, and `nuxi typecheck`. The audit is
  skipped, with a log line, with `audit: false` and `nitro.noPublicDir: true`. When the client build or
  prerendering fails, Nitro never reaches `compiled`, so nothing is audited and the original error is
  kept.
- **Build failure.** When the report fails the build, or the requested JSON report cannot be written,
  the module throws `[framework-shield] Build failed: <reasons>` and the build exits with code 1.
- **JSON report.** Written before the build fails, through a temporary file and a rename. Paths inside
  `.output` or any directory copied into the public output (`public/` among them) are rejected before
  the build. Skipped audits neither write nor delete a report.
- **Logging.** Through a logger that follows `logLevel`: `silent` hides the summary and the warnings,
  but a failing audit still fails the build.

## Compatibility

Tested with the packed packages, the Vite builder, `nuxi build` (Nitro `node-server`), and
`nuxi generate` (`static`):

| Nuxt          | Node.js                   | Status   |
| ------------- | ------------------------- | -------- |
| 3.15.4        | 20.19.1, 22.24.0, 24.24.0 | Tested   |
| 3.21.11       | 20.19.1, 22.24.0, 24.24.0 | Tested   |
| 4.7.1         | 22.24.0, 24.24.0          | Tested   |
| 3.14.1592     | 22.24.0                   | Rejected |
| 5.0.0-alpha.0 | 22.24.0                   | Rejected |

Node.js 20.18.3 is rejected. Other Nuxt releases, Nitro presets, the Webpack and Rspack builders,
`nuxi dev`, and Windows are not tested. Nuxt 3.15.4 `nuxi generate` was verified with unstorage
1.17.5: with unstorage 1.17.6, Nuxt 3.15.4 prerendering fails, also without Framework Shield.

## Limitations

- Compressed variants (`.gz`, `.br`) count toward budget totals like any other deployed file.
- A build that fails before Nitro's `compiled` hook leaves a previous JSON report unchanged, without
  a message.
- Nuxt's client source maps contain absolute paths of the build machine; the audit reports how many,
  never the paths.

The complete guide, with recipes and every message explained, is
[docs/nuxt.md](https://github.com/rizuki4658/framework-shield/blob/main/docs/nuxt.md).

## License

MIT
