import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// Internal: the single source of the messages users see.
import { MESSAGES } from '../../../packages/nuxt/src/messages.js'

const GUIDE = readFileSync(new URL('../../../docs/nuxt.md', import.meta.url), 'utf8')

/** The ```text blocks of the Troubleshooting section of docs/nuxt.md. */
function documentedMessages(): string[] {
  const start = GUIDE.indexOf('\n## Troubleshooting\n')
  const end = GUIDE.indexOf('\n## ', start + 1)
  expect(start).toBeGreaterThan(-1)
  const section = GUIDE.slice(start, end === -1 ? undefined : end)
  return [...section.matchAll(/```text\n([\s\S]*?)\n```/g)].map((match) => match[1] ?? '')
}

describe('Troubleshooting in docs/nuxt.md', () => {
  it('quotes every message of the module exactly, and nothing else', () => {
    expect([...documentedMessages()].sort()).toEqual([...Object.values(MESSAGES)].sort())
  })

  it('quotes each message once', () => {
    const documented = documentedMessages()

    expect(new Set(documented).size).toBe(documented.length)
  })
})
