import { posix } from 'node:path'
import type { BuildContext } from '../build/context.js'

// Only <script> and <link> elements carry Subresource Integrity. Quoted values
// are matched as a whole, so a `>` inside an attribute does not end the tag.
// Every alternative starts with a different character, so matching is linear.
const SRI_TAG = /<(?:script|link)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i

function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>()
  // Skip the `<` and the tag name; the closing `>` matches nothing.
  for (const match of tag.slice(1).matchAll(ATTRIBUTE)) {
    const name = (match[1] as string).toLowerCase()
    attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attributes
}

function pathnameOf(url: string): string | undefined {
  let pathname: string
  if (URL_SCHEME.test(url) || url.startsWith('//')) {
    try {
      pathname = new URL(url, 'https://base.invalid').pathname
    } catch {
      return undefined
    }
  } else {
    pathname = url.split(/[?#]/, 1)[0] as string
  }
  try {
    return decodeURI(pathname)
  } catch {
    return pathname
  }
}

/**
 * Artifact paths an SRI-pinned URL may refer to. The deployment base path and
 * CDN host are unknown, so a URL matches every artifact whose path is a suffix
 * of the URL path, e.g. `/app/assets/a.js` matches `assets/a.js`. A relative
 * URL also matches the path it resolves to from the HTML file. Matching more
 * than necessary only skips more files, which is the safe direction.
 */
function referencedPaths(url: string, htmlPath: string, paths: readonly string[]): string[] {
  const pathname = pathnameOf(url.trim())
  if (pathname === undefined || pathname === '') {
    return []
  }
  const resolved = pathname.startsWith('/')
    ? undefined
    : posix.normalize(posix.join(posix.dirname(htmlPath), pathname))
  const suffix = `/${posix.normalize(pathname)}`
  return paths.filter((path) => path === resolved || suffix.endsWith(`/${path}`))
}

/**
 * Finds artifacts that must not be changed, because a derived file would no
 * longer match them. Returns the reasons per artifact path.
 */
export async function findProtectedArtifacts(
  build: BuildContext,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const reasons = new Map<string, string[]>()
  const add = (path: string, reason: string) => {
    const list = reasons.get(path) ?? []
    if (!list.includes(reason)) {
      list.push(reason)
    }
    reasons.set(path, list)
  }

  for (const { path } of build.artifacts) {
    if (build.getArtifact(`${path}.map`) !== undefined) {
      add(path, `its source map "${path}.map" would no longer match`)
    }
    for (const extension of ['.gz', '.br']) {
      if (build.getArtifact(`${path}${extension}`) !== undefined) {
        add(path, `its pre-compressed variant "${path}${extension}" would no longer match`)
      }
    }
  }

  // Every HTML artifact, wherever it is located in the output.
  const paths = build.artifacts.map((artifact) => artifact.path)
  for (const html of build.artifacts.filter((artifact) => artifact.kind === 'html')) {
    const text = await build.readText(html.path)
    for (const [tag] of text.matchAll(SRI_TAG)) {
      const attributes = attributesOf(tag)
      if (!attributes.has('integrity')) {
        continue
      }
      const url = attributes.get('src') ?? attributes.get('href')
      for (const path of url === undefined ? [] : referencedPaths(url, html.path, paths)) {
        add(path, `"${html.path}" pins its content with a Subresource Integrity hash`)
      }
    }
  }

  return reasons
}
