import test from 'ava'
import { render } from 'ink'
import { render as renderTest } from 'ink-testing-library'
import React from 'react'
import { Band } from '../band/band.js'
import App, { MIN_COLUMNS, MIN_ROWS, type AppProps } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import Help, { helpPages, helpSections } from '../ui/help.js'
import { RATE } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const PAGE_DOWN = '\u{1B}[6~'
const PAGE_UP = '\u{1B}[5~'
const UP = '\u{1B}[A'
const DOWN = '\u{1B}[B'

/**
The app at a size, with the frame after each key.
*/
const frames = async (
  columns: number,
  rows: number,
  keys: string[],
  sync?: AppProps['sync']
) => {
  const screen = new Screen(columns, rows)
  const input = new Keys()
  const band = new Band(RATE)
  const app = render(<App band={band} sync={sync} />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: input as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await wait(50)
  const shown: string[] = []
  for (const key of keys) {
    input.press(key)
    // eslint-disable-next-line no-await-in-loop
    await wait(30)
    shown.push(screen.last)
  }

  app.unmount()
  return { shown, band }
}

const SIZES = [
  [100, 30],
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const

for (const [columns, rows] of SIZES) {
  test.serial(
    `at ${columns}x${rows} Page Down reaches every key in the help`,
    async (t) => {
      const { shown } = await frames(columns, rows, [
        '?',
        ...Array.from({ length: 6 }, () => PAGE_DOWN),
      ])
      for (const frame of shown) {
        const lines = frame.split('\n')
        t.true(lines.length <= rows, `${lines.length} lines`)
        t.true(lines.every((line) => [...line].length <= columns))
      }

      const seen = shown.join('\n')
      for (const [title, keys] of helpSections()) {
        t.true(seen.includes(title), title)
        for (const [key, label] of keys) {
          t.true(seen.includes(key), `${key} at ${columns}x${rows}`)
          // Long labels may wrap, so look for their first word.
          t.true(seen.includes(label.split(' ', 1)[0]!), label)
        }
      }

      t.regex(seen, /Key releases/v)
    }
  )
}

test.serial('a small window says how to turn the pages', async (t) => {
  const { shown } = await frames(MIN_COLUMNS, MIN_ROWS, ['?', PAGE_DOWN])
  const [first, second] = shown
  t.regex(first!, /^ *1\/\d$/mv)
  t.regex(first!, /PgUp PgDn turn pages {2}\? or Esc closes help/v)
  t.not(first, second)
  t.regex(second!, /^ *2\/\d$/mv)
})

test.serial(
  '↓ and ↑ turn the pages of a help that has more than one',
  async (t) => {
    const { shown, band } = await frames(MIN_COLUMNS, MIN_ROWS, [
      '?',
      DOWN,
      DOWN,
      UP,
    ])
    t.regex(shown[1]!, /^ *2\/\d$/mv)
    t.regex(shown[2]!, /^ *3\/\d$/mv)
    t.regex(shown[3]!, /^ *2\/\d$/mv)
    // Behind the help, ↑ no longer shapes the sound.
    t.is(band.trackState.space, new Band(RATE).trackState.space)
    const back = await frames(MIN_COLUMNS, MIN_ROWS, ['?', PAGE_DOWN, PAGE_UP])
    t.is(back.shown[0], back.shown[2])
  }
)

test.serial('a big window shows the help on one page', async (t) => {
  const { shown } = await frames(160, 40, ['?'])
  t.notRegex(shown[0]!, /turn pages|^ *1\/\d$/mv)
  t.regex(shown[0]!, /\? or Esc closes help/v)
})

test.serial('the help opens on its first page again', async (t) => {
  const { shown } = await frames(MIN_COLUMNS, MIN_ROWS, [
    '?',
    PAGE_DOWN,
    '?',
    '?',
  ])
  t.regex(shown[3]!, /^ *1\/\d$/mv)
})

test('keys behind the help do nothing while it is open', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  controls.setHelpPages(1)
  controls.handleInput('?', inkKey())
  t.true(controls.getState().showHelp)
  const before = band.trackState.tone
  controls.handleInput('', inkKey({ rightArrow: true }))
  controls.handleInput('o', inkKey())
  controls.handleInput('2', inkKey())
  controls.handleInput('z', inkKey())
  t.is(band.trackState.tone, before)
  t.is(controls.getState().view, 'play')
  t.is(band.track, 0)
  t.is([...band.heldKeys()].length, 0)
  // On one page ↓ turns nothing and does nothing.
  controls.handleInput('', inkKey({ downArrow: true }))
  t.is(controls.getState().helpPage, 0)
  // Esc closes the help, and leaves the screen it was over.
  controls.handleInput('', inkKey({ escape: true }))
  t.false(controls.getState().showHelp)
  controls.dispose()
})

test.serial(
  'Page Down with the help shut is left to the screens',
  async (t) => {
    // On the Sound screen it still moves between sections.
    const { shown } = await frames(80, 24, ['o', PAGE_DOWN])
    t.not(shown[0], shown[1])
    t.notRegex(shown[1]!, /page \d of/v)
  }
)

test('the help notes how key releases are read, and sync', (t) => {
  const { lastFrame } = renderTest(
    <Help synced width={98} height={27} mode="estimated" />
  )
  const frame = lastFrame() ?? ''
  t.regex(frame, /Synced: play starts on the next bar/v)
  t.regex(frame, /Key releases: estimated/v)
  t.is(
    helpPages({ width: 98, height: 27, mode: 'native' }),
    1,
    'one page at 100x30'
  )
})

test('the help lists the problems still standing', (t) => {
  const { lastFrame } = renderTest(
    <Help
      width={98}
      height={27}
      mode="native"
      problems={['! No sound: install SoX']}
    />
  )
  t.regex(lastFrame() ?? '', /! No sound: install SoX/v)
})
