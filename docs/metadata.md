# Metadata comments

`createMetadataAnalyzer()` (`metadata`) is an **audit-only** Production Hardening analyzer. It never
deletes, rewrites, or optimizes anything, whatever `optimize` is set to. It is optional by default
(`{ required: true }` changes that): every finding is informational, so a failure is a warning, not
a failed build.

```ts
import { createAnalyzerRegistry, createMetadataAnalyzer } from '@framework-shield/core'

const registry = createAnalyzerRegistry([createMetadataAnalyzer()])
```

## Rules

| Rule                                 | Severity      | Reported when                                                                                                                                                                                     |
| ------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hardening/metadata-license-comment` | informational | A script or style starts with license or copyright comments (`/*!`, `@license`, `@preserve`, `(c)`, `©`, `copyright`). The message says to **keep** them, and counts version identifiers in them. |
| `hardening/metadata-comment`         | informational | A script or style starts with other comments, or an HTML document contains comments that are not functional markers. They are to be reviewed.                                                     |

One finding per artifact and rule, located at the first comment, with the number of comments. The
content of a comment is never reported. License and copyright comments are never recommended for
removal, and no comment is described as a security leak.

## Not reported

| Comment or file                                                                                          | Why                                                                                             | Source                                                                                                            |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `//# sourceMappingURL=…`, `/*# sourceMappingURL=… */`                                                    | Checked by the [source map analyzer](source-maps.md).                                           | –                                                                                                                 |
| `//# allFunctionsCalledOnLoad`                                                                           | V8 compile hint that Nuxt puts at the start of chunks.                                          | `nuxt/nuxt@v4.7.1` `packages/vite/src/plugins/compile-hints.ts:4, 46`                                             |
| `<!--[-->`, `<!--]-->`, `<!---->`                                                                        | Vue server-side rendering markers that hydration relies on.                                     | `vuejs/core@v3.5.47` `packages/server-renderer/src/render.ts:234, 260, 271, 278`                                  |
| `<!--teleport start-->`, `<!--teleport end-->`, `<!--teleport start anchor-->`, `<!--teleport anchor-->` | Vue teleport markers.                                                                           | `packages/server-renderer/src/helpers/ssrRenderTeleport.ts:17, 33, 49`                                            |
| `_nuxt/builds/latest.json`, `_nuxt/builds/meta/*.json`                                                   | Nuxt's app manifest, fetched by the client at runtime. Only scripts, styles, and HTML are read. | `packages/nuxt/src/app/plugins/check-outdated-build.client.ts:28`; `packages/nitro-server/src/app-manifest.ts:99` |

Every source reference is verified with `pnpm evidence:verify`.

## Evidence

| Fixture                    | Findings                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vue-standalone`           | License comment in `vue.global.prod.js` (the Vue banner `vue v3.5.47 … @license MIT`, 1 version identifier, `rollup.config.js:50-53, 144`); other comment in `app.js` (`/* global Vue */`, written by the application). |
| `vue-standalone-dev`       | The same, for `vue.global.js`.                                                                                                                                                                                          |
| All Vite and Nuxt fixtures | Nothing: their only comments are the compile hints and the Vue SSR markers above.                                                                                                                                       |

The fixture tests also check that no artifact changes, with `optimize: true`.

## Limitations

- **Leading comments only.** In scripts and styles, only comments before any code are read. Finding
  comments inside code reliably needs a parser, because comment-like text also occurs in strings and
  regular expressions: a broad pattern reported a false comment inside `vue.global.prod.js`. No
  parser dependency is added, so comments inside code are not detected.
- HTML comments inside `<script>`, `<style>`, and `<textarea>` are not reported. HTML is scanned
  with patterns, not a full HTML parser.
- Comments rendered from Vue templates with comments enabled are reported like any other HTML
  comment.
- `<meta name="generator">` is not detected yet: no fixture contains one.
