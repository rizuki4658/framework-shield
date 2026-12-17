import { DEFAULT_REDACTION_MAX_LENGTH, REDACTION_MASK, redact } from '@framework-shield/core'
import type { RedactedText } from '@framework-shield/core'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('redact', () => {
  it('masks every occurrence of a secret', () => {
    expect(redact('key=sk_live_123; again sk_live_123', { secrets: ['sk_live_123'] })).toBe(
      `key=${REDACTION_MASK}; again ${REDACTION_MASK}`,
    )
  })

  it('masks the longest secret first when secrets overlap', () => {
    expect(redact('token=abcdef', { secrets: ['abc', 'abcdef'] })).toBe(`token=${REDACTION_MASK}`)
  })

  it('ignores empty secrets', () => {
    expect(redact('unchanged', { secrets: [''] })).toBe('unchanged')
  })

  it('returns text without secrets unchanged', () => {
    expect(redact('const a = 1')).toBe('const a = 1')
  })

  it('replaces terminal escape sequences and other control characters', () => {
    expect(redact('\u001b[31mred\u0007\u009b')).toBe('�[31mred��')
  })

  it('keeps tabs and line breaks', () => {
    expect(redact('a\tb\r\nc')).toBe('a\tb\r\nc')
  })

  it(`truncates to ${String(DEFAULT_REDACTION_MAX_LENGTH)} code points by default`, () => {
    const result = redact('x'.repeat(500))

    expect(Array.from(result)).toHaveLength(DEFAULT_REDACTION_MAX_LENGTH)
    expect(result.endsWith('…')).toBe(true)
  })

  it('truncates to a custom length including the ellipsis', () => {
    expect(redact('abcdefgh', { maxLength: 5 })).toBe('abcd…')
    expect(redact('abcde', { maxLength: 5 })).toBe('abcde')
  })

  it('masks before truncating so no partial secret leaks', () => {
    const result = redact('prefix SECRETVALUE', { secrets: ['SECRETVALUE'], maxLength: 12 })

    expect(result).toBe('prefix [RED…')
    expect(result).not.toContain('SECRET')
  })

  it('does not split surrogate pairs when truncating', () => {
    expect(redact('😀😀😀', { maxLength: 2 })).toBe('😀…')
  })

  it.each([0, -1, 1.5, Number.NaN])('rejects maxLength %s', (maxLength) => {
    expect(() => redact('text', { maxLength })).toThrow(RangeError)
  })
})

describe('RedactedText', () => {
  it('can be used where a string is expected', () => {
    expectTypeOf<RedactedText>().toExtend<string>()
  })

  it('cannot be created from a plain string without redact()', () => {
    // @ts-expect-error -- a plain string is not RedactedText
    const unredacted: RedactedText = 'plain'

    expect(unredacted).toBe('plain')
    expectTypeOf(redact('plain')).toEqualTypeOf<RedactedText>()
  })
})
