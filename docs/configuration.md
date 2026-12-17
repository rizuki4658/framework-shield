# Configuration

Framework Shield uses one configuration shape for the Vite plugin, the Nuxt module, and the CLI.
Every option is optional.

```ts
import { defineConfig } from '@framework-shield/core'

export default defineConfig({
  audit: true,
  sourceMaps: 'forbid',
  failOn: 'high',
  rules: {
    'fingerprint/vue-devtools-hook': 'off',
  },
})
```

Framework Shield **never changes the build configuration of your project**. Options describe what
the audit checks and reports. Adapters may only apply changes that you opt into explicitly.

## Options

| Option       | Type                                  | Default      | Description                                                                                                                                         |
| ------------ | ------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`      | `boolean`                             | `true`       | Run analyzers and report findings.                                                                                                                  |
| `optimize`   | `boolean`                             | `false`      | Write the changes of the optimizers you register; otherwise a dry run. Opt-in. No optimizer ships built in; see [optimization.md](optimization.md). |
| `sourceMaps` | `'hidden' \| 'forbid' \| 'allow'`     | `'hidden'`   | Source map policy for the audit. Enforced by the source map analyzer; see below.                                                                    |
| `failOn`     | Severity or `'never'`                 | `'critical'` | Lowest severity that fails the build or the CLI exit code.                                                                                          |
| `rules`      | Object of rule id to `'off'`/severity | `{}`         | Turn rules off or change their severity.                                                                                                            |
| `budgets`    | Object of size limits in bytes        | `{}`         | Performance budgets, checked by the budget analyzer; see below.                                                                                     |

The defaults are also exported as `DEFAULT_CONFIG`.

### `sourceMaps`

Enforced by the source map analyzer (`createSourceMapAnalyzer`, Production Hardening) when the
adapter or CLI registers it. See [source-maps.md](source-maps.md) for the rules.

| Policy             | Checked by the audit                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `hidden` (default) | `.map` files may exist, but no artifact may reference a source map via `sourceMappingURL` (inline included). |
| `forbid`           | No source map may be left in the output: no `.map` file and no inline source map.                            |
| `allow`            | Source maps are allowed. Their presence is still reported.                                                   |

A violation is a `medium` finding of `hardening/source-map-policy`. Whether it fails the build
depends on `failOn`, like every other finding: with the default `failOn: 'critical'` it is reported
but does not fail the build. Use `failOn: 'medium'` (or lower) to fail on it.

`hidden` suits error-monitoring workflows (e.g. uploading source maps to Sentry) because the
bundle does not point to the maps. **It is not a protection on its own:** if the `.map` files are
deployed, anyone who guesses the URL can still download them. Remove them from the deployed output
after uploading, or use `forbid`.

### `failOn`

The build (or CLI) fails when at least one finding has this severity or higher. All findings are
reported regardless of this setting. Use `'never'` to only report.

Severity levels, from least to most severe: `informational`, `low`, `medium`, `high`, `critical`.
`critical` is reserved for verified exploitable exposure or proven production breakage, and
requires high confidence.

### `rules`

Keys are rule ids in the form `<pillar>/<kebab-case-name>`, where the pillar is one of
`performance`, `hardening`, `fingerprint`, or `quality`. Values are `'off'` or a severity.

**Fingerprint rules can never be `critical`.** Detecting a framework is not a critical risk on its
own, so the highest allowed severity for `fingerprint/*` rules is `high`.

### `budgets`

```ts
budgets: {
  compression: 'gzip', // 'none' | 'gzip' | 'brotli'; default 'gzip'
  script: { total: 200_000, each: 100_000 },
  style: { total: 50_000 },
  html: { each: 30_000 },
  asset: { total: 1_000_000 },
  all: { total: 1_500_000 },
}
```

Limits are positive integers in bytes; zero, negative, fractional, and non-numeric values are
rejected, and so are unknown keys. `total` limits the sum of a category, `each` every single artifact
in it; `all` takes `total` only. Every artifact belongs to exactly one category (artifacts that are
none of the four count only towards `all`), and source maps are never counted. A size equal to its
limit is within the budget. With no limit set, nothing is measured.

An exceeded budget is a `medium` finding of `performance/budget-exceeded`, governed by `failOn` like
every other finding. See [budgets.md](budgets.md).

## Validation

The configuration is validated when an adapter or the CLI initializes, before any work runs.

- Unknown options are errors, with a suggestion for likely typos, e.g.
  `unknown option "sourcemap". Did you mean "sourceMaps"?`
- Every problem is reported at once.
- An option set to `undefined` is treated as not set.
- Rule ids are checked for their format. Checking that a rule exists happens once rules are
  registered.

Use `validateConfig(input)` to get the result without throwing, or `resolveConfig(input)` to get
the resolved configuration or a `ConfigValidationError`.

## JSON Schema

`CONFIG_SCHEMA` is a JSON Schema (draft-07) of the same configuration, for editor completion and
validation of JSON configuration files. It is built from the same constants as the TypeScript types
and the validator, and tests assert that the schema and `validateConfig` accept and reject the same
inputs.
