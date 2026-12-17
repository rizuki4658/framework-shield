# Source maps

Source maps belong to **Production Hardening**: detecting them, deciding whether they are exposed,
and enforcing the `sourceMaps` policy. Fingerprint detection may later **consume** the results,
but it does not analyze source maps itself and does not re-implement the policy.

## Current state

| Part                                              | State                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `sourceMaps` option (`hidden`, `forbid`, `allow`) | Validated and resolved by the configuration. **Not enforced:** no analyzer checks it. |
| `.map` files                                      | Classified as `sourcemap` artifacts by the build context.                             |
| Optimization                                      | Skips files that have a sibling `.map` (see [optimization.md](optimization.md)).      |
| Source map analyzer (Production Hardening)        | Not implemented.                                                                      |
| Fingerprint use of source maps                    | Not implemented; it depends on the analyzer above.                                    |

Until the analyzer exists, an audit reports nothing about source maps, whatever the policy.

## Fixture baseline

No fixture contains a source map: no `.map` file and no `sourceMappingURL` reference in any script,
style, or HTML file, in every fixture location. `tests/fingerprint/source-maps.test.ts` checks this
on every test run, and checks that the playgrounds do not configure source maps.

The reason is the default settings, verified at the fixture versions by `pnpm evidence:verify`:

| Tool       | Default                                                                                   | Source                                                      |
| ---------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Vite 8.4.4 | `build.sourcemap: false`                                                                  | `vitejs/vite@v8.4.4` `packages/vite/src/node/build.ts:401`  |
| Nuxt 4.7.1 | Client source maps follow `dev`, so they are off for `nuxt build` and `nuxt generate`     | `nuxt/nuxt@v4.7.1` `packages/schema/src/config/build.ts:34` |
| Nuxt 4.7.1 | Server source maps are on, written to `.output/server`, which is not part of the fixtures | `packages/schema/src/config/build.ts:33`                    |

So the default fixtures cannot provide build evidence about source maps. The Phase 4 variants
`vite-spa-sourcemap` and `vite-spa-sourcemap-hidden` can; see the findings below.

## Findings (Phase 4 STEP 1)

These observations come from building fixture variants. They are recorded without any personal path
or user name. No severity is assigned yet; the impact is analyzed in Phase 4 STEP 2.

**Vite 8.4.4 (`vite-spa-sourcemap`, `vite-spa-sourcemap-hidden`, committed).** The source map's
`sources` are relative paths through the dependency store, which include package versions, for
example `../../../../../node_modules/.pnpm/@vue+shared@3.5.47/node_modules/...`, and
`sourcesContent` embeds the original sources. No absolute local path was found. `build.sourcemap:
true` adds a `sourceMappingURL` reference to the script; `'hidden'` writes the same kind of map
without the reference.

**Nuxt 4.7.1 (`sourcemap.client: true`, `nuxt generate`, not committed).**

- Two of the six client source maps (`_nuxt/*.js.map`) contained **absolute local build paths** in
  `sourcesContent`: generated (virtual) Nuxt modules import other modules by absolute path, and the
  maps embed that generated code. The paths reveal the directory layout of the machine that built
  the application.
- One client source map differed between two builds with identical inputs: a generated identifier of
  the form `components_plugin_<hash>` in `names` and `sourcesContent` changed. The JavaScript output
  itself was identical. The cause has not been investigated.

Dependency paths with versions (Vite) and absolute local build paths (Nuxt) are different kinds of
information and are not to be treated as the same. Behavior verified with the Vite variants is not
evidence for Nuxt.

## Integration contract (planned)

The analyzer is planned in Production Hardening, as part of Phase 4 together with development
artifact auditing. The following describes what Fingerprint needs
from it; it is a design note, not an implemented API, and changes when the analyzer is designed.

The Hardening analyzer would report, per source map in the build output:

- the `.map` artifact path;
- the artifacts that reference it through `sourceMappingURL`, if any (this decides `hidden`);
- whether `sourcesContent` is present, i.e. whether the original source is embedded;
- the `sources` paths, normalized and redacted;
- the policy result for the configured `sourceMaps` value, as a hardening finding.

Fingerprint would consume only the normalized `sources` paths, to find framework packages, for
example paths through `node_modules/@vue/runtime-core/` or `node_modules/nuxt/`. This is a
hypothesis: with pnpm, such paths may even contain package versions (for example
`.pnpm/vue@3.5.47/`), but nothing here is verified until a fixture with source maps exists.

Rules for the integration:

- One source map analyzer, in Production Hardening. Fingerprint never parses `.map` files.
- Fingerprint findings from source maps follow the same evidence rules as the catalog: source
  evidence and build evidence from a committed fixture.
- A version read from a source path is reported only when the path proves it; otherwise no
  version is claimed.
- The exposure of source maps (a hardening finding) and the framework they reveal (a fingerprint
  finding) stay separate findings, so the policy is decided in one place.

## Deferred work

| Item                                                                                        | Owner                         |
| ------------------------------------------------------------------------------------------- | ----------------------------- |
| Source map analyzer and `sourceMaps` policy enforcement                                     | Production Hardening, Phase 4 |
| Fixtures with source maps enabled (for example Vite `build.sourcemap: true` and `'hidden'`) | Production Hardening, Phase 4 |
| Fingerprint signatures from `sources` paths                                                 | Fingerprint, after both above |
