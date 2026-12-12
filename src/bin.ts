#!/usr/bin/env node
import process from 'node:process'
import { launchProblem } from '@gfargo/tsoundkit/launch'

// React runs its development build unless told otherwise, which is slower and
// warns on the terminal. Tests import the app directly and keep it.
process.env['NODE_ENV'] ??= 'production'

const problem = launchProblem({
  name: 'tband',
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  // These print or write files and exit, so they work in a pipe or a script.
  // Every tband flag takes a value, so `--song export` names a song.
  plainCommands: ['export', 'convert', 'kits'],
})
if (problem === undefined) {
  await import('./cli.js')
} else {
  console.error(problem)
  process.exitCode = 1
}
