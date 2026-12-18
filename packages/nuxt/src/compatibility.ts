// Version checks for the Nuxt module, as pure functions so they can be tested
// with any version. See docs/compatibility.md.

import { formatMessage, MESSAGES } from './messages.js'

export { SUPPORTED_NODE_RANGE, SUPPORTED_NUXT_RANGE } from './support.js'

function parseVersion(version: string): [number, number, number] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  if (match === null) {
    return undefined
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Why this Node.js version cannot run the module, or `undefined` when it can. */
export function nodeVersionProblem(version: string): string | undefined {
  const parsed = parseVersion(version)
  const supported =
    parsed !== undefined &&
    ((parsed[0] === 20 && parsed[1] >= 19) ||
      (parsed[0] === 22 && parsed[1] >= 12) ||
      parsed[0] > 22)
  return supported ? undefined : formatMessage(MESSAGES.nodeUnsupported, { version })
}

/**
 * Why this Nuxt version is not supported, or `undefined` when it is: Nuxt
 * 3.15 and later 3.x releases, and Nuxt 4. Nuxt 5 and later are rejected
 * until they are tested.
 */
export function nuxtVersionProblem(version: string | undefined): string | undefined {
  const parsed = version === undefined ? undefined : parseVersion(version)
  if (version === undefined || parsed === undefined) {
    return MESSAGES.nuxtUnreadable
  }
  const [major, minor] = parsed
  if ((major === 3 && minor >= 15) || major === 4) {
    return undefined
  }
  return major > 4
    ? formatMessage(MESSAGES.nuxtUntested, { version, major: String(major) })
    : formatMessage(MESSAGES.nuxtUnsupported, { version })
}

/**
 * Throws when the module cannot run with these versions.
 *
 * @throws {Error} describing the unsupported version and pointing to the CLI.
 */
export function assertCompatible(versions: {
  readonly node: string
  readonly nuxt: string | undefined
}): void {
  const problem = nodeVersionProblem(versions.node) ?? nuxtVersionProblem(versions.nuxt)
  if (problem !== undefined) {
    throw new Error(problem)
  }
}
