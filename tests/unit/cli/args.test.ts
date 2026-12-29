import { describe, expect, it } from 'vitest'
// Internal: the parser is not a public export of the CLI package.
import { parseArgs, UsageError } from '../../../packages/cli/src/args.js'

describe('CLI arguments', () => {
  it('parses global help, audit help and version', () => {
    expect(parseArgs(['--help'])).toEqual({ kind: 'help' })
    expect(parseArgs(['audit', '--help'])).toEqual({ kind: 'help', command: 'audit' })
    expect(parseArgs(['--version'])).toEqual({ kind: 'version' })
  })

  it('parses a directory and --report-json in both forms', () => {
    expect(parseArgs(['audit', './dist'])).toEqual({ kind: 'audit', directory: './dist' })
    expect(parseArgs(['audit', '--report-json', './report.json', './dist'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportJson: './report.json',
    })
    expect(parseArgs(['audit', './dist', '--report-json=report.json'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportJson: 'report.json',
    })
  })

  it('parses --config in both forms', () => {
    expect(parseArgs(['audit', './dist', '--config', 'ci.json'])).toEqual({
      kind: 'audit',
      directory: './dist',
      config: 'ci.json',
    })
    expect(parseArgs(['audit', '--config=ci.mjs', '--report-json=r.json', './dist'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportJson: 'r.json',
      config: 'ci.mjs',
    })
    expect(() => parseArgs(['--config', 'ci.json'])).toThrow(
      new UsageError('Unknown option "--config".'),
    )
  })

  it('accepts a directory that starts with a dash after --', () => {
    expect(parseArgs(['audit', '--', '-dist'])).toEqual({ kind: 'audit', directory: '-dist' })
  })

  it('rejects an unknown command or option', () => {
    expect(() => parseArgs(['build', './dist'])).toThrow(new UsageError('Unknown command "build".'))
    expect(() => parseArgs(['--bogus'])).toThrow(new UsageError('Unknown option "--bogus".'))
    expect(() => parseArgs(['audit', './dist', '-x'])).toThrow(
      new UsageError('Unknown option "-x".'),
    )
  })

  it('rejects missing, repeated and valueless options', () => {
    expect(() => parseArgs(['audit', './dist', '--report-json'])).toThrow(
      new UsageError('Option "--report-json" requires a value.'),
    )
    expect(() =>
      parseArgs(['audit', './dist', '--report-json', 'a.json', '--report-json', 'b.json']),
    ).toThrow(new UsageError('Option "--report-json" is given more than once.'))
    expect(() => parseArgs(['--help=x'])).toThrow(
      new UsageError('Option "--help" does not take a value.'),
    )
  })

  it('rejects a missing command, directory or extra argument', () => {
    expect(() => parseArgs([])).toThrow(new UsageError('Missing command.'))
    expect(() => parseArgs(['audit'])).toThrow(
      new UsageError('Missing directory: framework-shield audit <directory>.'),
    )
    expect(() => parseArgs(['audit', './dist', 'extra'])).toThrow(
      new UsageError('Unexpected argument "extra".'),
    )
    expect(() => parseArgs(['--version', 'extra'])).toThrow(
      new UsageError('Unexpected argument "extra".'),
    )
  })

  it('lets --help win over other options and positionals', () => {
    expect(parseArgs(['audit', './dist', 'extra', '--help'])).toEqual({
      kind: 'help',
      command: 'audit',
    })
  })

  it('parses --report-terminal in both forms', () => {
    expect(parseArgs(['audit', './dist', '--report-terminal', 'detailed'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportTerminal: 'detailed',
    })
    expect(parseArgs(['audit', '--report-terminal=summary', './dist'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportTerminal: 'summary',
    })
  })

  it.each([
    [['--report-terminal', 'verbose'], '"verbose"'],
    [['--report-terminal=Detailed'], '"Detailed"'],
    [['--report-terminal=\u001B[31m'], '"\\u001b[31m"'],
  ])('rejects --report-terminal %j', (args, received) => {
    expect(() => parseArgs(['audit', './dist', ...args])).toThrow(
      new UsageError(
        `Option "--report-terminal" must be "summary" or "detailed", received ${received}.`,
      ),
    )
  })

  it('rejects --report-terminal without a value, or given twice', () => {
    expect(() => parseArgs(['audit', './dist', '--report-terminal'])).toThrow(
      new UsageError('Option "--report-terminal" requires a value.'),
    )
    expect(() =>
      parseArgs(['audit', './dist', '--report-terminal=summary', '--report-terminal=detailed']),
    ).toThrow(new UsageError('Option "--report-terminal" is given more than once.'))
  })

  it('parses --report-html in both forms', () => {
    expect(parseArgs(['audit', './dist', '--report-html', 'r.html'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportHtml: 'r.html',
    })
    expect(parseArgs(['audit', '--report-html=r.html', '--report-json=r.json', './dist'])).toEqual({
      kind: 'audit',
      directory: './dist',
      reportJson: 'r.json',
      reportHtml: 'r.html',
    })
    expect(() => parseArgs(['audit', './dist', '--report-html'])).toThrow(
      new UsageError('Option "--report-html" requires a value.'),
    )
  })
})
