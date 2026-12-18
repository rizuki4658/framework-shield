# Vite plugin

> **In development (Phase 5).** The plugin validates its options and checks versions, but it does
> **not audit the build output yet**: the audit is added in Phase 5 STEP 2.

```ts
// vite.config.ts
import { frameworkShield } from '@framework-shield/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [frameworkShield({ sourceMaps: 'forbid' })],
})
```

## API

```ts
export type FrameworkShieldViteOptions = FrameworkShieldConfig
export function frameworkShield(options?: FrameworkShieldViteOptions): Plugin
```

The options are the Framework Shield configuration ([configuration.md](configuration.md)); there are
no adapter-specific options yet.

| Property  | Value              | Meaning                                                  |
| --------- | ------------------ | -------------------------------------------------------- |
| `name`    | `framework-shield` |                                                          |
| `apply`   | `build`            | Only `vite build`; the development server is unaffected. |
| `enforce` | `post`             | Runs after the other plugins.                            |

## Checks when the plugin is created

`frameworkShield()` runs these checks when `vite.config` is loaded, so problems surface before the
build starts:

| Check         | Requirement                    | When it fails                                                                              |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| Node.js       | `^20.19.0 \|\| >=22.12.0`      | Error naming the detected version and pointing to the CLI.                                 |
| Vite          | Major 5, 6, 7, or 8            | Error; Vite 4 and older point to the CLI, Vite 9 and newer are reported as not tested yet. |
| Configuration | Valid Framework Shield options | `ConfigValidationError` from Core, listing every problem.                                  |

The Vite version comes from `import { version } from 'vite'`, which Vite 5 to 8 all export
(`this.meta.viteVersion` only exists from Vite 7). Untested majors are rejected rather than allowed
silently; the range is extended only after compatibility tests.

`optimize: true` logs a warning through Vite's logger: Framework Shield has no built-in optimizer, so
it performs no built-in optimization and does not modify the build output.

## Status

| Part                                   | State                                             |
| -------------------------------------- | ------------------------------------------------- |
| Plugin contract and version checks     | Implemented (STEP 1)                              |
| Audit of the build output              | Not yet (STEP 2)                                  |
| JSON report                            | Not yet (STEP 3)                                  |
| Compatibility tests on Vite 5, 6, 7, 8 | Not yet (STEP 4); all majors are still 🎯 targets |
