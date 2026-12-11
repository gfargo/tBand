import type { Key } from 'ink'
import type { KeyEventType } from './key-tracker.js'

export type KeyName =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'return'
  | 'escape'
  | 'tab'
  | 'backspace'
  | 'space'

/**
One key event, the same whether the terminal speaks the kitty keyboard
protocol or not.
*/
export type KeyPress = {
  /**
  The unshifted character on the key, lowercased: `z` for both `z` and `Z`,
  `1` for `!`. Empty for named keys.
  */
  char: string
  name: KeyName | undefined
  shift: boolean
  ctrl: boolean
  meta: boolean
  /**
  Press, repeat or release; undefined when the terminal doesn't say.
  */
  type: KeyEventType | undefined
}

// US layout: shifted symbol -> key.
const UNSHIFTED: Record<string, string> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: '-',
  '+': '=',
  '{': '[',
  '}': ']',
  '|': '\\',
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
  '~': '`',
}

/**
Turn Ink's `useInput` arguments into a `KeyPress`.
*/
export const normalizeKey = (input: string, key: Key): KeyPress => {
  let name: KeyName | undefined
  if (key.upArrow) {
    name = 'up'
  } else if (key.downArrow) {
    name = 'down'
  } else if (key.leftArrow) {
    name = 'left'
  } else if (key.rightArrow) {
    name = 'right'
  } else if (key.return) {
    name = 'return'
  } else if (key.escape) {
    name = 'escape'
  } else if (key.tab) {
    name = 'tab'
  } else if (key.backspace || key.delete) {
    name = 'backspace'
  } else if (input === ' ') {
    name = 'space'
  }

  let char = name === undefined ? input : ''
  let { shift } = key
  if (char.length === 1) {
    const base = UNSHIFTED[char]
    if (base !== undefined) {
      char = base
      shift = true
    } else if (char !== char.toLowerCase()) {
      char = char.toLowerCase()
      shift = true
    }
  } else if (char.length > 1) {
    // A paste or an unknown sequence: not a key we act on.
    char = ''
  }

  return {
    char,
    name,
    shift,
    ctrl: key.ctrl,
    meta: key.meta,
    type: key.eventType,
  }
}
