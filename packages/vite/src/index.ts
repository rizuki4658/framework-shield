import { resolve } from 'node:path'
import { ConfigValidationError, isSamePath } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import { version as viteVersion } from 'vite'
import type { Plugin, ResolvedConfig as ViteResolvedConfig } from 'vite'
import { auditOutput, skipMessage } from './audit.js'
import { assertCompatible } from './compatibility.js'
import { formatMessage, MESSAGES } from './messages.js'
import { resolveOptions } from './options.js'
import type { ReportOptions } from './options.js'
import { displayPath, reportFilePath, unsafeReason } from './report-file.js'
import type { Protected } from './report-file.js'

/** Options of the Vite plugin: the Framework Shield configuration and the report. */
export interface FrameworkShieldViteOptions extends FrameworkShieldConfig {
  /** Adapter only. Never passed to Core. */
  readonly report?: ReportOptions
}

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
  const { config, reportJson, reportBrotli, reportTerminal, reportHtml } = resolveOptions(options)
  let viteConfig: ViteResolvedConfig | undefined

  return {
    name: 'framework-shield',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      viteConfig = resolved
      const issues = [
        ['report.json', reportJson],
        ['report.html', reportHtml],
      ].flatMap(([path, value]) => {
        if (value === undefined) {
          return []
        }
        const unsafe = unsafeReason(
          resolved.root,
          reportFilePath(resolved.root, value),
          protectedDirs(resolved),
        )
        return unsafe === undefined ? [] : [{ path: path as string, message: unsafe }]
      })
      if (
        reportJson !== undefined &&
        reportHtml !== undefined &&
        isSamePath(
          reportFilePath(resolved.root, reportJson),
          reportFilePath(resolved.root, reportHtml),
        )
      ) {
        issues.push({
          path: 'report.html',
          message: formatMessage(MESSAGES.reportSamePath, {
            path: displayPath(resolved.root, reportFilePath(resolved.root, reportHtml)),
          }),
        })
      }
      if (issues.length > 0) {
        throw new ConfigValidationError(issues)
      }
      if (config.optimize) {
        resolved.logger.warn(MESSAGES.optimizeWarning)
      }
    },
    async closeBundle(error?: unknown) {
      const { environment, meta } = this as HookContext
      const build: BuildConfig | undefined = environment?.config ?? viteConfig
      if (build === undefined) {
        return
      }
      const skipped = skipMessage({
        error,
        consumer: environment?.config.consumer,
        ssr: build.build.ssr as boolean | string | undefined,
        write: build.build.write,
        audit: config.audit,
      })
      if (skipped !== undefined) {
        build.logger.info(
          [
            skipped,
            ...(reportJson === undefined ? [] : [MESSAGES.reportNotUpdated]),
            ...(reportHtml === undefined ? [] : [MESSAGES.htmlReportNotUpdated]),
          ].join(' '),
        )
        return
      }
      await auditOutput({
        outDir: resolve(build.root, build.build.outDir),
        config,
        logger: build.logger,
        watchMode: meta?.watchMode === true,
        brotli: reportBrotli,
        terminal: reportTerminal,
        report:
          reportJson === undefined
            ? undefined
            : {
                root: build.root,
                file: reportFilePath(build.root, reportJson),
                protectedDirs: protectedDirs(build),
              },
        html:
          reportHtml === undefined
            ? undefined
            : {
                kind: 'html',
                root: build.root,
                file: reportFilePath(build.root, reportHtml),
                protectedDirs: protectedDirs(build),
              },
      })
    },
  }
}
