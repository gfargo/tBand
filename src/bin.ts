#!/usr/bin/env node
import process from 'node:process'

// React runs its development build unless told otherwise, which is slower and
// warns on the terminal. Tests import the app directly and keep it.
process.env['NODE_ENV'] ??= 'production'

/**
Commands that print and exit, so they work in a pipe or a script.
*/
const PLAIN_COMMANDS = new Set(['export', 'convert', 'kits'])

/**
The command word, if any. Every tband flag takes a value, so a flag written
as `--song name` skips the word after it.
*/
const commandOf = (words: readonly string[]): string | undefined => {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!
    if (!word.startsWith('-')) {
      return word
    }

    if (!word.includes('=')) {
      index++
    }
  }

  return undefined
}

/**
Whether these arguments open the full-screen app, which needs a terminal.
*/
const needsTerminal = (words: readonly string[]): boolean =>
  !words.includes('--help') &&
  !words.includes('--version') &&
  !PLAIN_COMMANDS.has(commandOf(words) ?? '')

const given = process.argv.slice(2)
if (needsTerminal(given) && !(process.stdin.isTTY && process.stdout.isTTY)) {
  console.error('tband needs an interactive terminal')
  process.exit(1)
}

await import('./cli.js')
