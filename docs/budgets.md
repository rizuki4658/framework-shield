# Bundle measurement and budgets

## `measureBundle(build, { compression })`

Measures every artifact of a build except source maps, independently of any budget:

| Field                    | Content                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `artifacts`              | Path, category, raw size (always), and the compressed size unless `compression` is `'none'`.   |
| `categories`             | Totals per category: `script`, `style`, `html`, `asset`, and `other`.                          |
| `all`                    | Every measured artifact, each counted once.                                                    |
| `compression`, `runtime` | The compression used, the Node.js, zlib, and Brotli versions, gzip level 9, Brotli quality 11. |

Categories follow the artifact kinds of the build context and are mutually exclusive. Compression
uses the `zlib` module of Node.js (gzip level 9; Brotli quality 11, text mode), so there is no extra
dependency and it works on Node.js 14. With `'none'`, no artifact is read: sizes come from the build
context. The report has its own totals per category, `metrics`, measured with the same settings by `measureBundleMetrics` (see [reporting.md](reporting.md#metrics)).

Compressed sizes depend on the zlib and Brotli versions bundled with Node.js, so they can differ
slightly between Node.js versions. Raw sizes do not.

## `createBudgetAnalyzer()`

The `budgets` analyzer checks the `budgets` option (see [configuration.md](configuration.md#budgets)).
It is **required** by default (`{ required: false }` changes that): budgets are checks you configured,
so a failed measurement makes the audit `incomplete` instead of passing silently. Without any limit it
reads no artifact and reports nothing.

| Rule                          | Severity | Confidence |
| ----------------------------- | -------- | ---------- |
| `performance/budget-exceeded` | medium   | high       |

Findings, in this order: for each of `script`, `style`, `html`, `asset`, the `total` limit, then the
`each` limit; then `all.total`.

- An exceeded `total` limit is one finding, with the measured size and the limit.
- An exceeded `each` limit is **one** finding per category, with the number of artifacts over the
  limit and at most five of them (largest first, then by path), each with its size and the limit.

Only paths relative to the build output are reported. Severity follows `SEVERITY_DEFINITIONS`
("a configured performance budget is exceeded" is `medium`), and the build fails only according to
`failOn` (for example `failOn: 'medium'`) or a rule override such as
`rules: { 'performance/budget-exceeded': 'high' }`.

## Budget compliance in the report

`createReport({ …, config })` adds `budgets` to the report: every configured limit as `within`,
`exceeded`, or `not-measured`, with the measured total or the number of artifacts over an `each`
limit. It reads the findings above and the report's metrics; see
[reporting.md](reporting.md#budget-compliance). The Vite plugin, the Nuxt module, and the CLI pass
their configuration.

## Limitations

- Sizes are measured on the build output, not on what a server sends: the server's compression
  settings and HTTP overhead are not known.
- Budgets do not distinguish initially loaded artifacts from lazily loaded chunks.
