// A small argument parser for the commands of the CLI: positional arguments,
// long options, `--option value`, `--option=value`, and `--` before arguments
// that start with a dash. Runs on Node.js 14.18, which has no util.parseArgs.

import { formatMessage, MESSAGES } from './messages.js'

export type ParsedArgs =
  | { readonly kind: 'help'; readonly command?: 'audit' }
  | { readonly kind: 'version' }
  | {
      readonly kind: 'audit'
      readonly directory: string
      readonly reportJson?: string
      readonly reportHtml?: string
      readonly reportTerminal?: TerminalMode
      readonly config?: string
    }

/** The values of `--report-terminal` and `report.terminal`. */
export type TerminalMode = 'summary' | 'detailed'

/** Invalid command-line usage: exit code 2. The message never has a stack. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

const COMMANDS = ['audit'] as const
type Command = (typeof COMMANDS)[number]

/** Options of each command; `true` takes a value. `--help` is everywhere. */
const OPTIONS: Readonly<Record<Command | 'global', Readonly<Record<string, boolean>>>> = {
  global: { help: false, version: false },
  audit: {
    help: false,
    'report-json': true,
    'report-html': true,
    'report-terminal': true,
    config: true,
  },
}

function isCommand(value: string): value is Command {
  return (COMMANDS as readonly string[]).includes(value)
}

function usageError(template: string, values: Readonly<Record<string, string>>): UsageError {
  return new UsageError(formatMessage(template, values))
}

/**
 * Parses `argv` (without the node and script paths).
 *
 * @throws {UsageError} for an unknown command or option, a missing,
 *   unexpected, or invalid value, a repeated option, or a missing or extra
 *   argument.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const first = argv[0]
  const command = first !== undefined && !first.startsWith('-') ? first : undefined
  if (command !== undefined && !isCommand(command)) {
    throw usageError(MESSAGES.unknownCommand, { command })
  }
  const known = OPTIONS[command ?? 'global']
  const options = new Map<string, string | true>()
  const positionals: string[] = []
  let onlyPositionals = false

  for (let i = command === undefined ? 0 : 1; i < argv.length; i += 1) {
    const token = argv[i] as string
    if (onlyPositionals || !token.startsWith('--') || token === '-') {
      if (!onlyPositionals && token.startsWith('-') && token !== '-') {
        throw usageError(MESSAGES.unknownOption, { option: token })
      }
      positionals.push(token)
      continue
    }
    if (token === '--') {
      onlyPositionals = true
      continue
    }
    const equals = token.indexOf('=')
    const name = token.slice(2, equals === -1 ? undefined : equals)
    const option = `--${name}`
    const takesValue = known[name]
    if (takesValue === undefined) {
      throw usageError(MESSAGES.unknownOption, { option })
    }
    if (options.has(name)) {
      throw usageError(MESSAGES.repeatedOption, { option })
    }
    if (!takesValue) {
      if (equals !== -1) {
        throw usageError(MESSAGES.unexpectedValue, { option })
      }
      options.set(name, true)
      continue
    }
    const value = equals !== -1 ? token.slice(equals + 1) : argv[i + 1]
    if (value === undefined || value === '' || (equals === -1 && value.startsWith('--'))) {
      throw usageError(MESSAGES.missingValue, { option })
    }
    if (equals === -1) {
      i += 1
    }
    options.set(name, value)
  }

  // --help wins over everything else, then --version.
  if (options.has('help')) {
    return command === undefined ? { kind: 'help' } : { kind: 'help', command }
  }
  if (options.has('version')) {
    if (positionals.length > 0) {
      throw usageError(MESSAGES.unexpectedArgument, { argument: positionals[0] as string })
    }
    return { kind: 'version' }
  }
  if (command === undefined) {
    if (positionals.length > 0) {
      throw usageError(MESSAGES.unexpectedArgument, { argument: positionals[0] as string })
    }
    throw new UsageError(MESSAGES.missingCommand)
  }

  const [directory, extra] = positionals
  if (directory === undefined) {
    throw new UsageError(MESSAGES.missingDirectory)
  }
  if (extra !== undefined) {
    throw usageError(MESSAGES.unexpectedArgument, { argument: extra })
  }
  const reportJson = options.get('report-json')
  const reportHtml = options.get('report-html')
  const reportTerminal = options.get('report-terminal')
  const config = options.get('config')
  if (
    typeof reportTerminal === 'string' &&
    reportTerminal !== 'summary' &&
    reportTerminal !== 'detailed'
  ) {
    throw usageError(MESSAGES.reportTerminalOption, { received: JSON.stringify(reportTerminal) })
  }
  return {
    kind: 'audit',
    directory,
    ...(typeof reportJson === 'string' ? { reportJson } : {}),
    ...(typeof reportHtml === 'string' ? { reportHtml } : {}),
    ...(typeof reportTerminal === 'string' ? { reportTerminal } : {}),
    ...(typeof config === 'string' ? { config } : {}),
  }
}
