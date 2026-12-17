# Fingerprint detection engine

`@framework-shield/core` provides a framework-independent engine that searches build artifacts
for **fingerprint signatures**: text that reveals which framework or tool produced the build.

The engine contains no signatures. Catalogs for Vue 3, Vite, and Nuxt are planned for Phase 3,
with every signature verified against the framework source and real builds. A catalog is plain
data registered with `createFingerprintAnalyzer`.

## Signatures

```ts
import { createFingerprintAnalyzer } from '@framework-shield/core'

const analyzer = createFingerprintAnalyzer({
  id: 'example-fingerprint',
  required: false,
  rules: [
    {
      id: 'fingerprint/example-runtime',
      pillar: 'fingerprint',
      title: 'Example runtime signature',
      description: 'The Example runtime is identifiable in the bundle.',
      defaultSeverity: 'informational',
    },
  ],
  signatures: [
    {
      id: 'example-global',
      ruleId: 'fingerprint/example-runtime',
      description: 'The Example runtime global is present.',
      artifactKinds: ['script'],
      pattern: '__EXAMPLE__',
      confidence: 'high',
      runtimeRequired: true,
    },
  ],
})
```

| Field             | Meaning                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `id`              | Kebab-case id, unique within the analyzer. Named in the finding message.                      |
| `ruleId`          | A `fingerprint/*` rule declared in `rules`. Several signatures may share one rule.            |
| `description`     | One authored sentence on what a match reveals. It must not quote artifact content.            |
| `artifactKinds`   | Artifact kinds to search, e.g. `['script']` or `['html']`.                                    |
| `pattern`         | Case-sensitive literal text.                                                                  |
| `confidence`      | How certain a match identifies the framework.                                                 |
| `runtimeRequired` | Whether the application needs the signature at runtime.                                       |
| `remediation`     | Optional, and only when `runtimeRequired` is `false`. Phase 3 catalogs supply the safe steps. |

The options are validated when the analyzer is created. Invalid catalogs, such as a duplicate
signature id, an undeclared or unused rule, or an empty pattern, throw an error that lists every
problem.

`required` has no default; it is decided per analyzer. A failed required analyzer makes the audit
`incomplete` and fails the build. A failed optional analyzer is reported as a warning diagnostic
and does not fail the build.

## Findings

Each matched signature produces **one finding for the whole build**, not one per file:

- `severity`: the rule's `defaultSeverity`. Fingerprint findings are never `critical`; users can
  change the severity with `rules` in the configuration.
- `confidence`: the signature's confidence.
- `evidence`, in this order:
  1. Measurement `files`: the number of distinct files containing the signature.
  2. Measurement `occurrences`: the total number of occurrences across those files.
  3. Up to 5 snippets (`MAX_FINGERPRINT_SNIPPETS`) with file, line, and column.

The counts always cover every occurrence, not only the snippets shown.

Snippets prefer distinct files: first the first occurrence of each file in path order, then the
second occurrence of each file, and so on. Paths are compared by code unit, so the order is the same
on every machine and every build.

Each snippet holds the match plus at most 40 characters of context on each side, never the whole
file, and passes through `redact()` before it enters the finding.

A runtime-required signature always gets an `unsafe` remediation that says not to remove it.
Framework Shield never recommends stripping a signature the application needs.

## Limitations

- **Literal patterns only.** Regular expressions are not supported, which keeps scans of large
  bundles fast and rules out ReDoS. Support can be added later without changing existing
  signatures.
- **Occurrences do not overlap.** `aa` occurs twice in `aaaaa`, not four times.
- **Columns count UTF-16 code units,** as source maps do. Lines end at `\n` (which also covers
  `\r\n`); a lone `\r` does not start a new line.
- **Redaction cannot mask unknown secrets.** Snippets have control characters neutralized and are
  truncated, but a secret that happens to sit next to a signature is masked only once a secret
  detector supplies it to `redact()`. The reporting engine (Phase 2 STEP 7) performs a final
  redaction check.
- **Artifacts are read as UTF-8 text.** Searching binary kinds such as `asset` is possible but
  rarely useful.
- **A match is not proof.** A literal can appear in unrelated code, which is why every signature
  declares a confidence. Detecting a framework is never critical on its own.
