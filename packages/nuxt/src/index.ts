import { resolveConfig } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import type { NuxtModule } from 'nuxt/schema'
import { assertCompatible } from './compatibility.js'
import { MESSAGES } from './messages.js'

/** Options of the Nuxt module, under the `frameworkShield` key of nuxt.config. */
export type FrameworkShieldNuxtOptions = FrameworkShieldConfig

const META = { name: '@framework-shield/nuxt', configKey: 'frameworkShield' } as const

/**
 * The Framework Shield Nuxt module. A plain Nuxt module function, without
 * `@nuxt/kit`: Nuxt calls it with the inline module options and the Nuxt
 * instance, and reads its metadata through `getMeta`.
 *
 * When Nuxt sets it up, it checks the Node.js and Nuxt versions and validates
 * the `frameworkShield` options, so problems surface before the build starts.
 * It does nothing in `nuxt dev`.
 *
 * @throws {Error} when the Node.js or Nuxt version is not supported, or the
 *   options are passed as module options instead of under `frameworkShield`.
 * @throws {ConfigValidationError} when the options are invalid.
 */
const frameworkShield: NuxtModule<FrameworkShieldNuxtOptions> = (inlineOptions, nuxt) => {
  assertCompatible({ node: process.versions.node, nuxt: nuxt._version })
  // Nuxt passes the options of `modules: [[module, options]]` here, `{}` without
  // them. Only the config key is read, so inline options are not ignored silently.
  if (Object.keys(inlineOptions).length > 0) {
    throw new Error(MESSAGES.inlineOptions)
  }
  resolveConfig((nuxt.options as { frameworkShield?: unknown }).frameworkShield)
  if (nuxt.options.dev) {
    return
  }
  // The audit of the build output is added in Phase 6 STEP 2.
}

frameworkShield.getMeta = () => Promise.resolve(META)

export default frameworkShield
