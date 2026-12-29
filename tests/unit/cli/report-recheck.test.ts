// The HTML report path is checked again right before writing: a symlink can
// change while the audit runs, after run() checked both report paths.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Io } from '../../../packages/cli/src/run.js'
import { EXIT, run } from '../../../packages/cli/src/run.js'

// After the JSON report is written, `alias` becomes a link to `reports`: the
// state after run()'s check, before the HTML report is written.
const hook = vi.hoisted(() => ({ link: undefined as undefined | (() => void) }))
vi.mock('@framework-shield/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@framework-shield/core')>()
  return {
    ...core,
    writeReportFile: async (file: string, content: string) => {
      await core.writeReportFile(file, content)
      if (file.endsWith('.json')) hook.link?.()
    },
  }
})

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fs-cli-recheck-')))
  mkdirSync(join(root, 'out'))
  writeFileSync(join(root, 'out', 'app.js'), 'console.log("ok");\n')
  mkdirSync(join(root, 'reports'))
  hook.link = () => {
    symlinkSync(join(root, 'reports'), join(root, 'alias'))
  }
})

afterEach(() => {
  hook.link = undefined
  rmSync(root, { recursive: true, force: true })
})

function capture(): { io: Io; out: () => string; err: () => string } {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    io: {
      stdout: { write: (text: string) => stdout.push(text) },
      stderr: { write: (text: string) => stderr.push(text) },
    },
    out: () => stdout.join(''),
    err: () => stderr.join(''),
  }
}

// Symlinks need privileges on Windows.
describe.skipIf(process.platform === 'win32')(
  'CLI: the HTML report path, checked again before writing (POSIX only)',
  () => {
    it('does not write the HTML report over the JSON report when a symlink appeared, exit 1', async () => {
      const io = capture()
      const code = await run(
        ['audit', 'out', '--report-json', 'reports/fs.json', '--report-html', 'alias/fs.json'],
        io.io,
        { cwd: root },
      )

      // run() accepted both paths: alias did not exist yet.
      expect(existsSync(join(root, 'alias'))).toBe(true)
      expect(code).toBe(EXIT.failed)
      expect(io.out()).toContain('JSON report written to reports/fs.json.\n')
      expect(io.out()).not.toContain('HTML report written')
      expect(io.err()).toBe(
        'framework-shield: The HTML report was not written: it is now the same file as the JSON report.\n',
      )
      expect(io.err()).not.toContain(root)
      const json = readFileSync(join(root, 'reports', 'fs.json'), 'utf8')
      expect(json.startsWith('{\n  "schemaVersion": 2,')).toBe(true)
      expect(json).not.toContain('<!doctype html>')
    })

    it('writes both reports when the symlink leads to different files', async () => {
      const io = capture()
      const code = await run(
        ['audit', 'out', '--report-json', 'reports/fs.json', '--report-html', 'alias/fs.html'],
        io.io,
        { cwd: root },
      )

      expect(code).toBe(EXIT.passed)
      expect(io.out()).toContain('HTML report written to alias/fs.html.\n')
      expect(
        readFileSync(join(root, 'reports', 'fs.html'), 'utf8').startsWith('<!doctype html>\n'),
      ).toBe(true)
      expect(readFileSync(join(root, 'reports', 'fs.json'), 'utf8').startsWith('{\n')).toBe(true)
    })
  },
)
