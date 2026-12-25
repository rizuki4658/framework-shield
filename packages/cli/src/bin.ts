#!/usr/bin/env node
import { EXIT, run, withoutPaths } from './run.js'

run(process.argv.slice(2), process).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    // run() catches its own errors; this only guards against a rejected promise.
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`framework-shield: unexpected error: ${withoutPaths(message)}\n`)
    process.exitCode = EXIT.internal
  },
)
