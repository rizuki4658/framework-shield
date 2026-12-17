# Measurements

Phase 4 builds an optimizer only when measurements show a meaningful gain. Vite 8 and Nuxt 4 already
minify their output, so re-minifying may gain nothing. This page describes how candidate minifiers
are measured against the default fixtures, and the result.

```bash
pnpm measure:baseline   # measure and write measurements/baseline.json and baseline.md
pnpm measure:check      # recompute the deterministic part and compare it with the committed file
```

## Method

| Aspect            | Choice                                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixtures          | The four default fixtures (`vue-standalone`, `vite-spa`, `nuxt-ssr`, `nuxt-generate`), build output only.                                                 |
| Artifacts         | Scripts and styles are transformed; HTML is measured only.                                                                                                |
| Candidates        | JavaScript: terser 5.51.4, esbuild 0.28.2. CSS: Lightning CSS 1.33.0, CSSO 5.0.5. Installed only in the private `tools/measure` package, never published. |
| Sizes             | Raw UTF-8 bytes, gzip (level 9), and Brotli (quality 11, text mode) with the `zlib` built into Node.js. **Brotli is the deciding metric.**                |
| Change            | SHA-256 before and after.                                                                                                                                 |
| Syntax validity   | The output parses again with the same tool.                                                                                                               |
| Asset references  | The static URLs and module specifiers in the artifact (quoted file paths, `import`/`from` specifiers, CSS `url()` and `@import`) must be identical.       |
| Source map impact | In the source map variants, the number of artifacts the optimization pipeline would skip because of a sibling `.map`.                                     |
| Timing            | Median of 5 runs, in a separate `timings` section. Machine dependent; informational only.                                                                 |

Tool settings are chosen to be equivalent, not left at their defaults: legal comments are kept by all
tools, nothing is lowered to an older syntax target or prefixed, and output is UTF-8 (esbuild escapes
non-ASCII characters by default, which would penalize it). ES modules (Vite and Nuxt chunks) and
classic scripts (`vue-standalone`) are configured accordingly. The exact options are recorded in
`baseline.json`.

### Threshold

A candidate is worth **further investigation** for an artifact kind only if, on at least one default
fixture, it saves **at least 1% and at least 1 KB of Brotli**, with valid syntax and unchanged
references. JavaScript and CSS are judged separately. Meeting the threshold is not approval to build
an optimizer: STEP 5 still assesses risk and feasibility.

### Reproducibility

`baseline.json` separates the deterministic result from `timings`. `pnpm measure:check` recomputes
the deterministic part and requires it to be identical, including the Node.js, zlib, and Brotli
versions (compressed sizes depend on them), the tool versions and options, and the SHA-256 of every
fixture manifest and input artifact. It explains whether a difference comes from the environment, the
tools, or the fixtures. Timings are never compared.

## Result

Measured with Node.js 22.24.0. No candidate meets the threshold on any default fixture.

| Kind       | Best candidate | Best result                                                                             | Meets threshold |
| ---------- | -------------- | --------------------------------------------------------------------------------------- | --------------- |
| JavaScript | terser         | `nuxt-generate`: 786 B Brotli (1.18%); `nuxt-ssr`: 671 B (1.02%). Above 1%, below 1 KB. | No              |
| JavaScript | esbuild        | Larger output on every fixture: 779 B to 2,845 B more Brotli (3.4% to 5.0%).            | No              |
| CSS        | CSSO           | 101 B Brotli on the Nuxt fixtures (6.93% of 1.42 KB of CSS).                            | No              |
| CSS        | Lightning CSS  | 27 B Brotli on the Nuxt fixtures.                                                       | No              |

All outputs parsed again, and all static references were unchanged. The full per-artifact and
per-fixture numbers are in [`measurements/baseline.md`](../measurements/baseline.md).

Following the Phase 4 decision, **no optimizer is built and no dependency is added** on this basis.
The output of Vite 8.4.4 and Nuxt 4.7.1 with default settings is already close to what these tools
produce, and esbuild with equivalent settings produces larger output than the existing build.

Future consideration, not in scope: output that is not minified (for example a standalone page with
hand-written scripts, or older build tools) may benefit more. That needs its own fixtures and
baseline before any claim. In `vue-standalone`, the hand-written `app.js` is the only unminified
script.

## Decision (Phase 4 STEP 5)

**No JavaScript or CSS optimizer is built.** No candidate meets the threshold on any default
fixture, which was the precondition for even investigating an optimizer. Following the Phase 4
decisions:

- no optimizer is added to the optimization pipeline;
- no optimizer dependency is added, and the planned optional package (`@framework-shield/optimizers`)
  is not created;
- already optimal output is not transformed: Framework Shield never re-minifies the output of Vite
  or Nuxt.

Further reasons against building one, besides the threshold:

- The best result (terser, 786 B Brotli on `nuxt-generate`) is below 1 KB, while any transformation
  carries a risk that this project cannot measure: there is no functional (browser) test, only
  syntax and static reference checks.
- esbuild with equivalent settings makes every fixture larger.
- CSS is small in the fixtures (at most 1.42 KB Brotli in total); the best saving is 101 B.

`optimize: true` therefore only has an effect with optimizers you register yourself.

This decision holds for the measured versions (Vue 3.5.47, Vite 8.4.4, Nuxt 4.7.1) and tools. It is
revisited only with new evidence:

- output that is not minified (for example standalone pages with hand-written scripts, or older
  build tools), with its own fixtures and baseline;
- new framework or tool versions: regenerate the fixtures and run `pnpm measure:baseline`; a changed
  result makes `pnpm measure:check` fail.

## What the measurement does not show

| Property               | Shown by this measurement                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| Syntax validity        | Yes: the output parses.                                                                          |
| Reference consistency  | Partly: static references are identical. Dynamic paths built at runtime are not compared.        |
| Functional correctness | **No.** Parsing is not evidence that the application behaves the same; there is no browser test. |

Other limitations:

- Results hold for the fixture versions and these tool versions and options only.
- The reference extraction is pattern-based, not a parser. Matches are restricted to URL-safe
  characters so they never span code; an earlier, looser pattern reported false changes caused by
  renamed variables inside template literals.
- Compressed sizes can differ with other zlib or Brotli builds; `measure:check` reports such a
  difference as an environment change.
