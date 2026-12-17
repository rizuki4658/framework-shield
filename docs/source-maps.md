# Source maps

Source maps belong to **Production Hardening**: detecting them, deciding whether they are exposed,
and enforcing the `sourceMaps` policy. Fingerprint detection may later **consume** the results,
but it does not analyze source maps itself and does not re-implement the policy.

## Source map analyzer (Phase 4 STEP 2)

```ts
import { createAnalyzerRegistry, createSourceMapAnalyzer } from '@framework-shield/core'

const registry = createAnalyzerRegistry([createSourceMapAnalyzer()])
```

The analyzer (`source-maps`) enforces the `sourceMaps` policy and reports facts about the source
maps in the build output. It is **required** by default (`{ required: false }` changes that): a
failure makes the audit `incomplete`, so a policy check never passes silently.

It finds source maps as `.map` artifacts and as inline `data:` URIs, and references as
`sourceMappingURL` comments at the start of a line in scripts (`//#`) and styles (`/*# … */`).
References are resolved relative to the artifact (or to the output root for `/…`); `http:`,
`https:`, and `//` references are external.

| Rule                                   | Default severity | Reported when                                                                                                                                                                                   |
| -------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hardening/source-map-policy`          | medium           | The output violates the policy: under `forbid`, every map file and inline map; under `hidden`, every `sourceMappingURL` reference (to an existing or missing file, an external URL, or inline). |
| `hardening/source-map-present`         | informational    | A map the policy allows: every map under `allow`; unreferenced map files under `hidden`.                                                                                                        |
| `hardening/source-map-embedded-source` | informational    | A map embeds original source in `sourcesContent` (counted), whatever the policy.                                                                                                                |
| `hardening/source-map-local-path`      | medium           | A map contains absolute file system paths of the build machine (counted), whatever the policy.                                                                                                  |

All findings have `high` confidence: they come from parsing the artifacts directly. Maps that cannot
be parsed produce an `invalid-source-map` warning diagnostic; the policy still applies to them.

**Severity.** The analyzer sees the build output, not the deployment. It cannot establish that an
artifact is publicly accessible or that the full application source is exposed, so a policy
violation or embedded source is never rated `high` automatically. A policy violation is `medium`:
with the default `failOn: 'critical'` it is reported but does not fail the build; `failOn: 'medium'`
fails on it. There is no policy-specific build failure: `failOn` and `report.outcome.failBuild` work
as for every other finding.

**Local paths.** POSIX paths count only under well-known root directories (`/Users`, `/home`,
`/root`, `/private`, `/tmp`, `/var`, `/opt`, `/srv`, `/mnt`, `/Volumes`, `/usr`, `/etc`,
`/workspace`, `/builds`), plus Windows drive paths and `file:///` URLs. URL paths (`/assets/…`,
`https://host/home/…`), relative package paths, virtual modules, and aliases do not count. The paths
themselves are never reported, only their number.

### Fixture evidence

| Fixture                     | `hidden`                        | `forbid`                | `allow` |
| --------------------------- | ------------------------------- | ----------------------- | ------- |
| `vite-spa-sourcemap`        | policy (the referencing script) | policy (the map file)   | present |
| `vite-spa-sourcemap-hidden` | present                         | policy (the map file)   | present |
| `vite-spa-sourcemap-inline` | policy (the inline map)         | policy (the inline map) | present |
| The six other fixtures      | nothing                         | nothing                 | nothing |

Every Vite map also gets an `embedded-source` finding (7 of 7 sources embedded). No committed fixture
contains absolute local paths, so `local-path` and references to missing maps are covered by
synthetic tests only. The Nuxt observation below is documented, not committed.

### Limitations

- The analyzer cannot tell what is deployed or publicly accessible; it reports what is in the build
  output.
- `sourceMappingURL` in HTML (inline `<script>` blocks) and `SourceMap` HTTP headers are not checked.
- Local path detection is pattern-based and limited to the listed roots; other absolute paths (for
  example `/data/…`) are not detected.
- Nuxt source map behavior is not covered by committed fixtures.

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

Fingerprint integration is not part of Phase 4 STEP 2; Hardening and Fingerprint stay
independent. Fingerprint would consume only the normalized `sources` paths, to find framework packages, for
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

| Item                                                            | State                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| Source map analyzer and `sourceMaps` policy enforcement         | Done (Phase 4 STEP 2)                                  |
| Vite fixtures with source maps (`true`, `'hidden'`, `'inline'`) | Done (Phase 4 STEP 1 and 2)                            |
| Nuxt source map fixture without personal data                   | Open; the non-reproducible map is not investigated yet |
| Fingerprint signatures from `sources` paths                     | Open; a separate proposal, not part of Hardening       |
