// The Node.js version the tests run on, printed by the test process itself.
// CI's test matrix installs and builds with the development Node.js, then runs
// Vitest with another one, and sets FS_EXPECTED_NODE_MAJOR: a job cannot pass
// on a different Node.js without this test failing.

import { describe, expect, it } from 'vitest'

describe('the test runtime', () => {
  it('runs on the expected Node.js major version, when one is set', () => {
    console.log(`Tests run on Node.js ${process.version}`)
    const expected = process.env['FS_EXPECTED_NODE_MAJOR']
    if (expected !== undefined && expected !== '') {
      expect(process.versions.node.split('.')[0]).toBe(expected)
    }
  })
})
