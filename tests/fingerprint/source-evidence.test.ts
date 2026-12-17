import { describe, expect, it } from 'vitest'
import { EVIDENCE, NOT_OBSERVED } from './evidence/index.js'
import type { SourceEvidence } from './evidence/index.js'
import { DEVELOPMENT_ARTIFACT_EVIDENCE, METADATA_EVIDENCE } from '../hardening/evidence.js'
import { SOURCE_MAP_DEFAULTS } from './baseline.js'

// Needs network access to GitHub, so it only runs through `pnpm evidence:verify`.
const enabled = process.env['npm_lifecycle_event'] === 'evidence:verify'

const evidence: SourceEvidence[] = [
  ...[...EVIDENCE, ...NOT_OBSERVED].flatMap((entry) => entry.source),
  ...EVIDENCE.flatMap((entry) =>
    entry.classification.category === 'unclassified' ? [] : entry.classification.source,
  ),
  ...SOURCE_MAP_DEFAULTS,
  ...DEVELOPMENT_ARTIFACT_EVIDENCE,
  ...METADATA_EVIDENCE,
]
const files = new Map<string, Promise<string[]>>()

function lines(item: SourceEvidence): Promise<string[]> {
  const url = `https://raw.githubusercontent.com/${item.repository}/${item.ref}/${item.path}`
  let request = files.get(url)
  if (request === undefined) {
    request = fetch(url).then(async (response) => {
      if (!response.ok) {
        throw new Error(`${url}: HTTP ${String(response.status)}`)
      }
      return (await response.text()).split('\n')
    })
    files.set(url, request)
  }
  return request
}

describe.skipIf(!enabled)('source evidence', () => {
  it.each(
    evidence.map(
      (item) => [`${item.repository}@${item.ref} ${item.path}:${String(item.line)}`, item] as const,
    ),
  )(
    '%s contains its excerpt',
    async (_name, item) => {
      const source = await lines(item)

      expect(source[item.line - 1]).toContain(item.excerpt)
    },
    30_000,
  )
})
