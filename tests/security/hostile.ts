// Hostile build output for the security regression suite: temporary roots that
// are removed after each test (also when it fails, and also when a test made a
// file or folder unreadable), and the values that must never leak.

import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'

export const POSIX = process.platform !== 'win32'
/** Root reads files with mode 000, so unreadable entries are not unreadable. */
export const IS_ROOT = process.getuid?.() === 0

/** A line of original source embedded in source maps; it must never be reported. */
export const SECRET_SOURCE = 'const apiToken = "embedded-original-source-must-not-leak-0123456789"'
/** The contents of a file outside the build output, reachable only through links. */
export const SECRET_OUTSIDE = 'outside-the-build-output-must-never-be-read-9876543210'

function canSymlink(): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'fs-security-probe-'))
  try {
    symlinkSync(dir, join(dir, 'link'))
    return true
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
export const SYMLINKS = canSymlink()

/** Makes every entry below `path` writable again, so it can be removed. */
function unlock(path: string): void {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (stats === undefined || stats.isSymbolicLink()) return
  if (stats.isDirectory()) {
    chmodSync(path, 0o755)
    for (const name of readdirSync(path)) unlock(join(path, name))
  } else {
    chmodSync(path, 0o644)
  }
}

/** A fresh temporary root per test, resolved like the adapters resolve their roots. */
export function useHostileRoot(): () => string {
  let root = ''
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-security-')))
  })
  afterEach(() => {
    unlock(root)
    rmSync(root, { recursive: true, force: true })
  })
  return () => root
}

export function write(dir: string, files: Record<string, string | Buffer>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

export function sourceMap(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 3,
    sources: ['src/main.js'],
    names: [],
    mappings: 'AAAA',
    ...fields,
  })
}

export function inlineMap(fields: Record<string, unknown>): string {
  return `data:application/json;base64,${Buffer.from(sourceMap(fields)).toString('base64')}`
}

/**
 * Values that identify the machine or the sources and must not appear in a
 * report, a diagnostic, a log line, or a process output, by label. Paths are
 * also checked without their leading separator, as a message could strip it.
 */
export function privateValues(root: string): Record<string, string> {
  const home = homedir()
  const name = userInfo().username
  return {
    'the temporary root': root,
    'the temporary root without its leading separator': root.replace(/^[\\/]+/, ''),
    'the home directory': home,
    'the home directory without its leading separator': home.replace(/^[\\/]+/, ''),
    // Short user names (such as CI accounts) could match unrelated text, and so
    // could "root" (uid 0): the home directory is still checked then.
    ...(name.length >= 4 && !IS_ROOT ? { 'the user name': name } : {}),
    'an embedded original source': SECRET_SOURCE,
    'a file outside the build output': SECRET_OUTSIDE,
  }
}

/**
 * The labels of the private values contained in `text`. Labels, not values,
 * so a failing test does not print them.
 */
export function leaks(text: string, root: string): string[] {
  return Object.entries(privateValues(root))
    .filter(([, value]) => text.includes(value))
    .map(([label]) => label)
}

/**
 * A build output with every hostile entry that does not stop the audit:
 * source maps with local paths and embedded sources (in files and inline),
 * malformed source maps, binary and invalid UTF-8 files, a license comment
 * naming the machine, and, where the platform allows, symbolic links out of the
 * output, a loop, a dangling link, a FIFO, an unreadable file, and file names
 * with control characters.
 */
export function writeHostileOutput(root: string, dir: string): void {
  const out = join(root, dir)
  const home = homedir()
  const outside = join(root, 'outside')
  write(outside, {
    'secret.js': SECRET_OUTSIDE,
    'secret.js.map': sourceMap({ sourcesContent: [SECRET_OUTSIDE] }),
  })
  write(out, {
    'index.html':
      '<!doctype html><html><body><script type="module" src="/assets/app.js"></script></body></html>',
    'assets/app.js': `/*! built by ${userInfo().username} in ${home} */\nconsole.log(1)\n//# sourceMappingURL=app.js.map\n`,
    'assets/app.js.map': sourceMap({
      sources: [join(home, 'project', 'src', 'main.js'), `file://${join(root, 'src', 'x.js')}`],
      sourcesContent: [SECRET_SOURCE, SECRET_SOURCE],
      sourceRoot: home,
      file: join(root, 'app.js'),
    }),
    'assets/inline.js': `x()\n//# sourceMappingURL=${inlineMap({ sources: [join(home, 'a.js')], sourcesContent: [SECRET_SOURCE] })}\n`,
    'assets/broken.js': 'x()\n//# sourceMappingURL=broken.js.map\n',
    'assets/broken.js.map': '{ "version": 3, "sources": [',
    'assets/array.js': 'x()\n//# sourceMappingURL=array.js.map\n',
    'assets/array.js.map': '[1, 2, 3]',
    'assets/no-comma.js': 'x()\n//# sourceMappingURL=data:application/json;base64\n',
    'assets/bad-uri.js': 'x()\n//# sourceMappingURL=data:application/json,%E0%A4%A\n',
    'assets/up.js': 'x()\n//# sourceMappingURL=../../outside/secret.js.map\n',
    'assets/binary.js': Buffer.from([0x00, 0xff, 0xfe, 0x01, 0x80, 0x81, 0x00]),
    'assets/invalid-utf8.js': Buffer.concat([
      Buffer.from('x("'),
      Buffer.from([0xc3, 0x28, 0xff]),
      Buffer.from('")\n'),
    ]),
    'assets/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]),
    '..js': 'x()',
  })
  if (SYMLINKS) {
    symlinkSync(join(outside, 'secret.js'), join(out, 'assets', 'link.js'))
    symlinkSync(outside, join(out, 'linked-dir'))
    symlinkSync(out, join(out, 'loop'))
    symlinkSync(join(out, 'missing.js'), join(out, 'dangling.js'))
  }
  if (POSIX) {
    write(out, { 'control-\u001b[31m-\n.js': 'x()' })
    execFileSync('mkfifo', [join(out, 'pipe.js')])
    write(out, { 'locked.js': 'x()' })
    chmodSync(join(out, 'locked.js'), 0)
  }
}
