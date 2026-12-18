// Version checks for the Vite plugin, as pure functions so they can be tested
// with any version. See docs/compatibility.md.

import { formatMessage, MESSAGES } from './messages.js'
import { SUPPORTED_VITE_MAJORS } from './support.js'

export { SUPPORTED_NODE_RANGE, SUPPORTED_VITE_MAJORS } from './support.js'

function parseVersion(version: string): [number, number, number] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  if (match === null) {
    return undefined
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Why this Node.js version cannot run the plugin, or `undefined` when it can. */
export function nodeVersionProblem(version: string): string | undefined {
  const parsed = parseVersion(version)
  const supported =
    parsed !== undefined &&
    ((parsed[0] === 20 && parsed[1] >= 19) ||
      (parsed[0] === 22 && parsed[1] >= 12) ||
      parsed[0] > 22)
  return supported ? undefined : formatMessage(MESSAGES.nodeUnsupported, { version })
}

/** Why this Vite version is not supported, or `undefined` when it is. */
export function viteVersionProblem(version: string): string | undefined {
  const parsed = parseVersion(version)
  if (parsed === undefined) {
    return formatMessage(MESSAGES.viteUnreadable, { version })
  }
  const [major] = parsed
  if (SUPPORTED_VITE_MAJORS.includes(major)) {
    return undefined
  }
  return major > Math.max(...SUPPORTED_VITE_MAJORS)
    ? formatMessage(MESSAGES.viteUntested, { version, major: String(major) })
    : formatMessage(MESSAGES.viteUnsupported, { version })
}

/**
 * Throws when the plugin cannot run with these versions.
 *
 * @throws {Error} describing the unsupported version and pointing to the CLI.
 */
export function assertCompatible(versions: { readonly node: string; readonly vite: string }): void {
  const problem = nodeVersionProblem(versions.node) ?? viteVersionProblem(versions.vite)
  if (problem !== undefined) {
    throw new Error(problem)
  }
}
