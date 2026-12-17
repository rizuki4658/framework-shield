import { describe, expect, it } from 'vitest'

// Verifies the unit project wiring (source alias + TypeScript transform).
// Replaced by real Core Engine tests in Phase 2.
describe('unit test setup', () => {
  it('imports @framework-shield/core from package sources', async () => {
    const core = await import('@framework-shield/core')

    expect(core).toBeTypeOf('object')
  })
})
