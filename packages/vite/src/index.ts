import { resolveConfig } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import { version as viteVersion } from 'vite'
import type { Plugin } from 'vite'
import { assertCompatible } from './compatibility.js'

/** Options of the Vite plugin: the Framework Shield configuration. */
export type FrameworkShieldViteOptions = FrameworkShieldConfig

const OPTIMIZE_WARNING =
  'optimize is enabled, but Framework Shield has no built-in optimizer, so it performs no ' +
  'built-in optimization. The build output is not modified by this option.'

/**
 * Creates the Framework Shield Vite plugin. It checks the Node.js and Vite
 * versions and validates the options when it is called, so problems surface
 * before the build starts. It only runs for `vite build`.
 *
 * @throws {Error} when the Node.js or Vite version is not supported.
 * @throws {ConfigValidationError} when the options are invalid.
 */
export function frameworkShield(options?: FrameworkShieldViteOptions): Plugin {
  assertCompatible({ node: process.versions.node, vite: viteVersion })
  const config = resolveConfig(options)

  return {
    name: 'framework-shield',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      if (config.optimize) {
        resolved.logger.warn(`[framework-shield] ${OPTIMIZE_WARNING}`)
      }
    },
  }
}
