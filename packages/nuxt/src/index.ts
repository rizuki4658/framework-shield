import { isAbsolute, resolve } from 'node:path'
import { ConfigValidationError, isSamePath } from '@framework-shield/core'
import type { FrameworkShieldConfig } from '@framework-shield/core'
import type { NuxtModule } from 'nuxt/schema'
import { auditPublicOutput, displayPath, unsafeReason } from './audit.js'
import type { NitroLike, ReportTarget } from './audit.js'
import { assertCompatible } from './compatibility.js'
import { formatMessage, MESSAGES } from './messages.js'
import { resolveOptions } from './options.js'
import type { ReportOptions } from './options.js'

/** Options of the Nuxt module, under the `frameworkShield` key of nuxt.config. */
export interface FrameworkShieldNuxtOptions extends FrameworkShieldConfig {
  /** Adapter only. Never passed to Core. */
  readonly report?: ReportOptions
}

const META = { name: '@framework-shield/nuxt', configKey: 'frameworkShield' } as const

/** Nuxt instances the module is set up for, so it runs at most once per build. */
const setUp = new WeakSet<object>()

/**
 * The Framework Shield Nuxt module. A plain Nuxt module function, without
 * `@nuxt/kit`: Nuxt calls it with the inline module options and the Nuxt
 * instance, and reads its metadata through `getMeta`.
 *
 * When Nuxt sets it up, it checks the Node.js and Nuxt versions and validates
 * the `frameworkShield` options, so problems surface before the build starts.
 * In `nuxt build` and `nuxt generate`, it audits the public output of Nitro at
 * Nitro's `compiled` hook, once the output is complete. It does nothing in
 * `nuxt dev` and `nuxi prepare`, or with `frameworkShield: false`.
 *
 * @throws {Error} when the Node.js or Nuxt version is not supported, or the
 *   options are passed as module options instead of under `frameworkShield`.
 * @throws {ConfigValidationError} when the options are invalid.
 */
const frameworkShield: NuxtModule<FrameworkShieldNuxtOptions> = (inlineOptions, nuxt) => {
  const options = (nuxt.options as { frameworkShield?: unknown }).frameworkShield
  // `false` disables the module. Nuxt 4 does not call the module then; Nuxt 3 does.
  if (options === false || setUp.has(nuxt)) {
    return
  }
  setUp.add(nuxt)
  assertCompatible({ node: process.versions.node, nuxt: nuxt._version })
  // Nuxt passes the options of `modules: [[module, options]]` here, `{}` without
  // them. Only the config key is read, so inline options are not ignored silently.
  if (Object.keys(inlineOptions).length > 0) {
    throw new Error(MESSAGES.inlineOptions)
  }
  const { config, reportJson, reportBrotli, reportTerminal, reportHtml } = resolveOptions(options)
  if (nuxt.options.dev || nuxt.options._prepare) {
    return
  }
  const { rootDir, srcDir } = nuxt.options
  const publicDir = nuxt.options.dir.public
  // Nuxt 3 keeps `dir.public` relative to the source directory; Nuxt 4 resolves it.
  const sourcePublicDir = isAbsolute(publicDir) ? publicDir : resolve(srcDir, publicDir)
  const target = (kind: 'json' | 'html', path: string | undefined): ReportTarget | undefined =>
    path === undefined
      ? undefined
      : { kind, root: rootDir, file: resolve(rootDir, path), sourcePublicDir }
  const report = target('json', reportJson)
  const html = target('html', reportHtml)
  if (report !== undefined && html !== undefined && isSamePath(report.file, html.file)) {
    throw new ConfigValidationError([
      {
        path: 'report.html',
        message: formatMessage(MESSAGES.reportSamePath, { path: displayPath(rootDir, html.file) }),
      },
    ])
  }
  nuxt.hook('nitro:init', (instance) => {
    const nitro = instance as unknown as NitroLike & {
      hooks: { hook(name: 'compiled', handler: () => Promise<void>): void }
    }
    // Nuxt 4 sets Nitro's logger to warnings only during builds, which would hide
    // the summary. A derived logger follows the Nuxt log level instead, without
    // changing Nitro's.
    // Checked before the build, when the Nitro output directories are known, and
    // again before the report is written.
    const issues = [report, html].flatMap((item) => {
      const unsafe = item === undefined ? undefined : unsafeReason(item, nitro)
      return item === undefined || unsafe === undefined
        ? []
        : [{ path: `report.${item.kind ?? 'json'}`, message: unsafe }]
    })
    if (issues.length > 0) {
      throw new ConfigValidationError(issues)
    }
    const logger = nitro.logger.create({ level: nuxt.options.logLevel })
    if (config.optimize) {
      logger.warn(MESSAGES.optimizeWarning)
    }
    // Public assets, prerendered pages, and compressed variants are complete
    // at `compiled`; at `prerender:done`, only the prerendered pages exist.
    nitro.hooks.hook('compiled', () =>
      auditPublicOutput(config, nitro, logger, report, reportBrotli, reportTerminal, html),
    )
  })
}

frameworkShield.getMeta = () => Promise.resolve(META)

export default frameworkShield
