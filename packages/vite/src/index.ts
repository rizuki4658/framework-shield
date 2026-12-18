import { resolve } from 'node:path'
import { ConfigValidationError } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import { version as viteVersion } from 'vite'
import type { Plugin, ResolvedConfig as ViteResolvedConfig } from 'vite'
import { auditOutput, skipReason } from './audit.js'
import { assertCompatible } from './compatibility.js'
import { resolveOptions } from './options.js'
import type { ReportOptions } from './options.js'
import { reportFilePath, unsafeReason } from './report-file.js'
import type { Protected } from './report-file.js'

/** Options of the Vite plugin: the Framework Shield configuration and the report. */
export interface FrameworkShieldViteOptions extends FrameworkShieldConfig {
  /** Adapter only. Never passed to Core. */
  readonly report?: ReportOptions
}

const OPTIMIZE_WARNING =
  'optimize is enabled, but Framework Shield has no built-in optimizer, so it performs no ' +
  'built-in optimization. The build output is not modified by this option.'

/** The parts of a build configuration the audit reads. */
interface BuildConfig {
  readonly root: string
  readonly publicDir: string
  readonly build: { readonly outDir: string; readonly write: boolean; readonly ssr?: unknown }
  readonly logger: { info(message: string): void; error(message: string): void }
}

/** Vite 6 and later run each build in an environment; Vite 5 has none. */
interface HookContext {
  readonly environment?: { readonly config: BuildConfig & { readonly consumer: string } }
  /** `watchMode` is set by Rollup (Vite 5 to 7) and Rolldown (Vite 8). */
  readonly meta?: { readonly watchMode?: boolean }
}

/** Directories the report must not be written into: both end up deployed. */
function protectedDirs(config: BuildConfig): Protected[] {
  return [
    { name: 'build.outDir', dir: resolve(config.root, config.build.outDir) },
    {
      name: 'publicDir',
      dir: config.publicDir === '' ? '' : resolve(config.root, config.publicDir),
    },
  ]
}

/**
 * Creates the Framework Shield Vite plugin. It checks the Node.js and Vite
 * versions and validates the options when it is called, so problems surface
 * before the build starts. It only runs for `vite build`, and audits the
 * client output after Vite has written it.
 *
 * @throws {Error} when the Node.js or Vite version is not supported.
 * @throws {ConfigValidationError} when the options are invalid.
 */
export function frameworkShield(options?: FrameworkShieldViteOptions): Plugin {
  assertCompatible({ node: process.versions.node, vite: viteVersion })
  const { config, reportJson } = resolveOptions(options)
  let viteConfig: ViteResolvedConfig | undefined

  return {
    name: 'framework-shield',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      viteConfig = resolved
      if (reportJson !== undefined) {
        const unsafe = unsafeReason(
          resolved.root,
          reportFilePath(resolved.root, reportJson),
          protectedDirs(resolved),
        )
        if (unsafe !== undefined) {
          throw new ConfigValidationError([{ path: 'report.json', message: unsafe }])
        }
      }
      if (config.optimize) {
        resolved.logger.warn(`[framework-shield] ${OPTIMIZE_WARNING}`)
      }
    },
    async closeBundle(error?: unknown) {
      const { environment, meta } = this as HookContext
      const build: BuildConfig | undefined = environment?.config ?? viteConfig
      if (build === undefined) {
        return
      }
      const reason = skipReason({
        error,
        consumer: environment?.config.consumer,
        ssr: build.build.ssr as boolean | string | undefined,
        write: build.build.write,
        audit: config.audit,
      })
      if (reason !== undefined) {
        build.logger.info(
          `[framework-shield] Audit skipped: ${reason}` +
            (reportJson === undefined ? '' : ' The JSON report was not updated.'),
        )
        return
      }
      await auditOutput({
        outDir: resolve(build.root, build.build.outDir),
        config,
        logger: build.logger,
        watchMode: meta?.watchMode === true,
        report:
          reportJson === undefined
            ? undefined
            : {
                root: build.root,
                file: reportFilePath(build.root, reportJson),
                protectedDirs: protectedDirs(build),
              },
      })
    },
  }
}
