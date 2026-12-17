# Optimization pipeline

`@framework-shield/core` provides a framework-independent pipeline that plans, measures, verifies,
and applies changes to build artifacts. The pipeline contains no optimizers, and **Framework Shield
ships none**: in Phase 4, candidate JavaScript and CSS minifiers showed no meaningful gain over the
output of Vite 8 and Nuxt 4 (see [measurements.md](measurements.md#decision-phase-4-step-5)). With
`optimize: true`, the pipeline only changes files when you pass your own optimizers to
`runOptimization`.

## Order of operations

Adapters are expected to run:

1. The build, which produces the output.
2. `runOptimization`, which plans the changes and applies them only when `optimize` is enabled.
3. `createBuildContext` again, because applying changes makes the earlier context stale.
4. `runAudit` on the new context, so the audit checks the artifacts that will be deployed.
5. `createReport` with both results and the new context. Adapters fail the build or the CLI exit
   code only through `report.outcome.failBuild`.

Core provides the two functions separately. The adapter decides the order.

## Optimizers

```ts
import type { Optimizer } from '@framework-shield/core'

const optimizer: Optimizer = {
  id: 'example-optimizer',
  safety: 'safe',
  artifactKinds: ['script'],
  async optimize({ artifact, content }) {
    return undefined // or the new content
  },
  async verify({ artifact, content }) {
    // Reject when the new content is invalid, e.g. when it no longer parses.
  },
}
```

- **Only `safe` optimizers exist.** A change that needs review is reported by an analyzer instead.
- **Optimizers never write files.** They return new content, and the pipeline decides what happens
  to it.
- **Only text artifacts can be optimized:** `script`, `style`, and `html`
  (`OPTIMIZABLE_ARTIFACT_KINDS`). Files that are not valid UTF-8 are skipped, and a byte order mark
  is kept.
- **Optimizers run in the order given,** each receiving the output of the previous one. Artifacts
  are processed in path order. Neither order depends on object or file system iteration.
- **A change must make the file smaller.** Output that is the same size or larger, measured in UTF-8
  bytes, is discarded.

Invalid options throw an error that lists every problem. Examples are duplicate or non-kebab-case
ids, optimizers that are not `safe`, binary artifact kinds, and a missing writer when `optimize` is
enabled.

## Dry run and apply

| `optimize`        | Mode      | Behavior                                                          |
| ----------------- | --------- | ----------------------------------------------------------------- |
| `false` (default) | `dry-run` | Plans and measures every change. Never calls the writer.          |
| `true`            | `apply`   | Writes the final content of each changed file through the writer. |

A dry run only reads the build output. It creates no files, including temporary files.

## Transactions and failures

Each optimizer is a transaction. If it throws, resolves to something other than a string or
`undefined`, or fails `verify`, **all** of its changes are discarded, including changes to files it
had already processed. The results of earlier optimizers are kept, and later optimizers continue
from them. The optimizer is marked `failed`, a warning diagnostic (`optimizer-failed` or
`verification-failed`) explains why, and the overall status becomes `partial`. This does not fail
the build: the output is still either the original or the result of optimizers that succeeded.

A writer failure is different. The pipeline stops writing, the status becomes `error`, and every
changed file is reported as `written`, `failed`, or `not-written`. A `write-failed` error diagnostic
states that the build output may be partially optimized. The report turns `error` into a failed
build; see [reporting.md](reporting.md).

| Status      | Meaning                                                               |
| ----------- | --------------------------------------------------------------------- |
| `completed` | Every optimizer completed; in `apply` mode, every change was written. |
| `partial`   | At least one optimizer failed and its changes were discarded.         |
| `error`     | The writer failed. Takes precedence over `partial`.                   |

The result traces every accepted step of a chain in `changes` (optimizer, path, size before and
after), and every changed file in `files` (original size, final size, and write status).

## Skipped artifacts

Changing a file can silently break files derived from it. The pipeline therefore skips, with an
`optimization-skipped` warning that lists every reason, any artifact that:

- has a sibling source map (`a.js` with `a.js.map`);
- has a pre-compressed variant (`a.js.gz` or `a.js.br`);
- is pinned by Subresource Integrity: referenced from a `<script>` or `<link>` with an `integrity`
  attribute in **any** HTML file of the build output.

The deployment base path and CDN host are unknown, so an SRI URL matches every artifact whose path
is a suffix of the URL path, plus the path a relative URL resolves to from its HTML file. For
example, `/app/assets/a.js` and `https://cdn.example.com/assets/a.js` both match `assets/a.js`.
Matching more files than necessary only skips more, which is the safe direction.

Regenerating source maps, compressed variants, or SRI hashes may be considered in Phase 4.

## Disk writer

`createDiskWriter(build)` returns the `ArtifactWriter` that the CLI and the Nuxt adapter share. The
pipeline depends only on the `ArtifactWriter` interface, so the Vite adapter can write into its
in-memory bundle instead.

The disk writer:

- writes only paths listed as artifacts of `build`, and rejects `..`, empty segments, and `\`;
- resolves the target directory and rejects it if it is outside the build output, for example
  because a directory was replaced by a symbolic link after the scan;
- rejects a target that is no longer a regular file, for example a symbolic link;
- writes to a new temporary file in the same directory (created exclusively, so an existing file is
  never reused), syncs it, keeps the original file mode, and renames it over the target;
- removes its temporary file when any step fails, and never removes a file it did not create.

## Limitations

- **Writing several files is not atomic.** Each file is replaced atomically by rename, but a
  failure can leave some files optimized and others not. The result says which.
- **Checks and writes are not one operation.** A file system changed by another process between
  the checks and the rename (TOCTOU) cannot be fully excluded.
- **File ownership is not preserved,** only the mode. Writing as a different user than the build
  changes the owner of rewritten files.
- **SRI detection reads HTML only,** with a quote-aware tag scanner instead of a full HTML parser.
  Integrity pinned from JavaScript (for example an import map or a dynamically created element) or
  from a server-side template outside the build output is not detected.
- **Source maps are detected by sibling name only.** A map referenced under a different name
  through `sourceMappingURL` is not detected yet.
- **Binary artifacts cannot be optimized yet.** Asset optimization in Phase 4 needs a byte-based
  optimizer input.
- **A read failure aborts the run** before anything is written, and `runOptimization` rejects.
