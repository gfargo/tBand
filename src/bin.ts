#!/usr/bin/env node
import process from 'node:process'
import { launchProblem } from '@gfargo/tsoundkit/launch'
import { FLAGS } from './flags.js'

// React runs its development build unless told otherwise, which is slower and
// warns on the terminal. Tests import the app directly and keep it.
process.env['NODE_ENV'] ??= 'production'

const problem = launchProblem({
  name: 'tband',
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  // These print or write files and exit, so they work in a pipe or a script.
  // `--song export` names a song, but `--sync export` exports.
  plainCommands: ['export', 'convert', 'kits'],
  flags: FLAGS,
})
if (problem === undefined) {
  await import('./cli.js')
} else {
  console.error(problem)
  process.exitCode = 1
}
