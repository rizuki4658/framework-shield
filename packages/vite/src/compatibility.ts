// Version checks for the Vite plugin, as pure functions so they can be tested
// with any version. See docs/compatibility.md.

export const SUPPORTED_NODE_RANGE = '^20.19.0 || >=22.12.0'
/** Majors that passed the compatibility tests. Extended only after testing. */
export const SUPPORTED_VITE_MAJORS: readonly number[] = [5, 6, 7, 8]

const CLI_HINT = 'Use the Framework Shield CLI to audit the build output instead.'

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
  return supported
    ? undefined
    : `The Framework Shield Vite plugin requires Node.js ${SUPPORTED_NODE_RANGE}, but this is ` +
        `Node.js ${version}. ${CLI_HINT}`
}

/** Why this Vite version is not supported, or `undefined` when it is. */
export function viteVersionProblem(version: string): string | undefined {
  const parsed = parseVersion(version)
  if (parsed !== undefined && SUPPORTED_VITE_MAJORS.includes(parsed[0])) {
    return undefined
  }
  const supported = `Vite ${SUPPORTED_VITE_MAJORS.join(', ')}`
  if (parsed === undefined) {
    return (
      `The Framework Shield Vite plugin supports ${supported}, but the Vite version ` +
      `"${version}" could not be read. ${CLI_HINT}`
    )
  }
  const newer = parsed[0] > Math.max(...SUPPORTED_VITE_MAJORS)
  return (
    `The Framework Shield Vite plugin supports ${supported}, but this is Vite ${version}. ` +
    (newer
      ? `Vite ${String(parsed[0])} has not been tested with the plugin yet. ${CLI_HINT}`
      : CLI_HINT)
  )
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
