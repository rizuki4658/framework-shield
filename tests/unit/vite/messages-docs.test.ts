import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// Internal: the single source of the messages users see.
import { formatMessage, MESSAGES } from '../../../packages/vite/src/messages.js'

const GUIDE = readFileSync(new URL('../../../docs/vite.md', import.meta.url), 'utf8')

/** The ```text blocks of the Troubleshooting section of docs/vite.md. */
function documentedMessages(): string[] {
  const start = GUIDE.indexOf('\n## Troubleshooting\n')
  const end = GUIDE.indexOf('\n## ', start + 1)
  expect(start).toBeGreaterThan(-1)
  const section = GUIDE.slice(start, end === -1 ? undefined : end)
  return [...section.matchAll(/```text\n([\s\S]*?)\n```/g)].map((match) => match[1] ?? '')
}

describe('Troubleshooting in docs/vite.md', () => {
  it('quotes every message of the plugin exactly, and nothing else', () => {
    expect([...documentedMessages()].sort()).toEqual([...Object.values(MESSAGES)].sort())
  })

  it('quotes each message once', () => {
    const documented = documentedMessages()

    expect(new Set(documented).size).toBe(documented.length)
  })
})

describe('formatMessage', () => {
  it('fills in every value once, without reading values as placeholders', () => {
    expect(formatMessage('{a} and {b}', { a: '{b}', b: 'x' })).toBe('{b} and x')
  })

  it('throws for a missing value', () => {
    expect(() => formatMessage('{a}')).toThrow('Missing message value "a"')
  })
})
