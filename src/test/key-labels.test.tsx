import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import App, {
  layersFooter,
  MIN_COLUMNS,
  MIN_ROWS,
  playFooter,
  scenesFooter,
  songFooter,
  soundFooter,
  typingFooter,
} from '../ui/app.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { RATE } from './helpers.js'
import { Keys, Screen } from './terminal.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const ROOMS = [MIN_COLUMNS - 2, 58, 78, 98]

const STATES = ['stopped', 'armed', 'first', 'playing', 'overdub'] as const

/**
Every footer tBand can show, at every width it is drawn at.
*/
const footers = (): string[] =>
  ROOMS.flatMap((room) => [
    ...STATES.map((state) =>
      playFooter({ state, hasLoop: state !== 'first' }, room)
    ),
    soundFooter(false, room),
    soundFooter(true, room),
    songFooter(room),
    scenesFooter(room),
    layersFooter(room),
    typingFooter('browse', room),
    typingFooter('rename', room),
  ])

/**
The keys a footer names: each of its parts, split on two spaces, starts
with one.
*/
const footerKeys = (footer: string): string[] =>
  footer.split('  ').map((part) => part.split(' ', 1)[0]!)

test('the help writes every letter key as a capital', (t) => {
  for (const [, rows] of HELP_SECTIONS) {
    for (const [keys] of rows) {
      for (const token of keys.split(/\s+/v)) {
        t.notRegex(token, /^[a-z]$/v, `${keys} writes ${token} as a capital`)
      }
    }
  }

  const screens = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Screens')![1]
  )
  t.is(screens.get('O'), 'Sound: shape the sound')
  t.is(screens.get('P  { }  L'), 'Sound: pad, section, reset')
})

test('footers write letter keys as capitals', (t) => {
  for (const footer of footers()) {
    for (const key of footerKeys(footer)) {
      t.notRegex(key, /^[a-z]$/v, `${footer} writes ${key} as a capital`)
    }
  }

  t.regex(
    playFooter({ state: 'stopped', hasLoop: false }, 98),
    /O sound {2}K song/v
  )
  t.true(soundFooter(true, 98).includes('L reset'))
  t.true(soundFooter(true, 98).includes('P hear pad'))
})

test('footers say Backspace takes back, as the help does', (t) => {
  for (const footer of footers()) {
    t.notRegex(footer, /undo/v, footer)
    // The typing footers' ⌫ deletes a letter, so they don't count here.
    const backspace = footer.startsWith('Type') ? [] : footerKeys(footer)
    t.false(backspace.includes('⌫') && !footer.includes('⌫ take back'), footer)
  }

  const help = HELP_SECTIONS.flatMap(([, rows]) =>
    rows.map(([, label]) => label)
  )
  t.true(help.some((label) => label.startsWith('take back')))
})

test('the play footer names take back at every width', (t) => {
  for (const room of ROOMS) {
    for (const state of STATES) {
      const text = playFooter({ state, hasLoop: state !== 'first' }, room)
      t.true(text.length <= room, `${text} fits in ${room}`)
      t.true(text.includes('⌫ take back'), `${text} at ${room}`)
    }
  }
})

test('the Song footer fits at every width and keeps take back', (t) => {
  t.is(
    songFooter(98),
    '↑↓ choose  ←→ change  Enter run  ⌫ take back key  Esc back'
  )
  for (const room of ROOMS) {
    const text = songFooter(room)
    t.true(text.length <= room, `${text} fits in ${room}`)
    t.true(text.includes('⌫ take back'), `${text} at ${room}`)
    t.true(text.endsWith('Esc back'))
  }

  t.is(
    songFooter(MIN_COLUMNS - 2),
    '↑↓ choose  ←→ change  Enter run  ⌫ take back  Esc back'
  )
  t.is(songFooter(20), '↑↓ choose  ←→ change  Enter run  Esc back')
})

test('the Scenes footer keeps take back where undo used to fit', (t) => {
  // At 60 columns the old footer showed ⌫ without / next.
  t.is(scenesFooter(58), 'Enter go / add  Delete remove  ⌫ take back  Esc back')
  t.true(scenesFooter(78).startsWith('↑↓ choose'))
  t.true(scenesFooter(78).includes('⌫ take back'))
  for (const room of ROOMS) {
    t.true(scenesFooter(room).length <= room, `fits ${room}`)
  }
})

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test.serial(
    `the play footer names take back at ${columns} by ${rows}`,
    async (t) => {
      const screen = new Screen(columns, rows)
      const input = new Keys()
      const app = render(<App band={new Band(RATE)} />, {
        stdout: screen as unknown as NodeJS.WriteStream,
        stdin: input as unknown as NodeJS.ReadStream,
        stderr: screen as unknown as NodeJS.WriteStream,
        debug: true,
        exitOnCtrlC: false,
        patchConsole: false,
      })
      await wait(50)
      const footer = screen.last.trimEnd().split('\n').at(-1)!
      app.unmount()
      t.true([...footer].length <= columns, `${footer} fits`)
      t.regex(footer, /⌫ take back/v)
      t.regex(footer, /\? help$/v)
      t.is(footer.includes('O sound  K song'), columns === 100)
    }
  )
}
