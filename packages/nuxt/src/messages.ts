// Every message the Nuxt module shows to users, in one place. `{name}` marks a
// value filled in by formatMessage.

import { SUPPORTED_NODE_RANGE, SUPPORTED_NUXT_RANGE } from './support.js'

const MODULE = 'The Framework Shield Nuxt module'
const CLI_HINT = 'Use the Framework Shield CLI to audit the build output instead.'

export const MESSAGES = {
  // Thrown when Nuxt sets up the module, for unsupported versions.
  nodeUnsupported: `${MODULE} requires Node.js ${SUPPORTED_NODE_RANGE}, but this is Node.js {version}. ${CLI_HINT}`,
  nuxtUnsupported: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but this is Nuxt {version}. ${CLI_HINT}`,
  nuxtUntested: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but this is Nuxt {version}. Nuxt {major} has not been tested with the module yet. ${CLI_HINT}`,
  nuxtUnreadable: `${MODULE} supports Nuxt ${SUPPORTED_NUXT_RANGE}, but the Nuxt version could not be read. ${CLI_HINT}`,
  // Thrown when options are passed in `modules` instead of the config key.
  inlineOptions: `${MODULE} reads its options from the frameworkShield key of nuxt.config, not from module options in modules. Move them to frameworkShield.`,
} as const

/** Fills in the `{name}` values of a message. */
export function formatMessage(
  template: string,
  values: Readonly<Record<string, string>> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name]
    if (value === undefined) {
      throw new Error(`Missing message value "${name}"`)
    }
    return value
  })
}
