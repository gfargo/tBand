import test from 'ava'
import { render } from 'ink'
import { render as renderTest } from 'ink-testing-library'
import React from 'react'
import { Band } from '../band/band.js'
import App, { MIN_COLUMNS, MIN_ROWS, type AppProps } from '../ui/app.js'
import Help, { helpPageKey, helpPages, helpSections } from '../ui/help.js'
import { RATE } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const PAGE_DOWN = '\u{1B}[6~'
const PAGE_UP = '\u{1B}[5~'
const UP = '\u{1B}[A'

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
  t.regex(first!, /more below \(page 1 of \d\)/v)
  t.regex(first!, /PgUp PgDn turn pages/v)
  t.not(first, second)
  t.regex(second!, /page 2 of/v)
})

test.serial(
  'the help names Page Up and Down, the keys that turn it',
  async (t) => {
    const { shown } = await frames(MIN_COLUMNS, MIN_ROWS, [
      '?',
      PAGE_DOWN,
      PAGE_DOWN,
      PAGE_DOWN,
      PAGE_DOWN,
    ])
    const pages = Number(
      /PgDn more below \(page 1 of (?<pages>\d+)\)/v.exec(shown[0]!)?.groups?.[
        'pages'
      ]
    )
    t.true(pages > 1 && pages <= 5)
    t.regex(
      shown[1]!,
      /PgUp (?:PgDn more above and below|more above) \(page 2 of/v
    )
    t.true(shown.at(-1)!.includes(`PgUp more above (page ${pages} of`))
    // ↑ ↓ shape the sound here, so the help never offers them for its pages.
    t.notRegex(shown.join('\n'), /[↑↓] more/v)
  }
)

test.serial('a big window shows the help on one page', async (t) => {
  const { shown } = await frames(160, 40, ['?'])
  t.notRegex(shown[0]!, /more below|PgDn/v)
  t.regex(shown[0]!, /\? or Esc closes help/v)
})

test.serial(
  'with the help open, ↑ still shapes the sound and Page Up turns back',
  async (t) => {
    const { shown, band } = await frames(MIN_COLUMNS, MIN_ROWS, [
      '?',
      PAGE_DOWN,
      UP,
    ])
    // ↑ leaves the help on the page it was on.
    t.regex(shown[1]!, /page 2 of/v)
    t.regex(shown[2]!, /page 2 of/v)
    t.true(band.trackState.space > new Band(RATE).trackState.space)
    const back = await frames(MIN_COLUMNS, MIN_ROWS, ['?', PAGE_DOWN, PAGE_UP])
    t.is(back.shown[0], back.shown[2])
  }
)

test.serial('the help opens on its first page again', async (t) => {
  const { shown } = await frames(MIN_COLUMNS, MIN_ROWS, [
    '?',
    PAGE_DOWN,
    '?',
    '?',
  ])
  t.regex(shown[3]!, /page 1 of/v)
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

test('only Page Up and Page Down turn the help', (t) => {
  t.is(helpPageKey(inkKey({ pageDown: true })), 1)
  t.is(helpPageKey(inkKey({ pageUp: true })), -1)
  t.is(helpPageKey(inkKey({ downArrow: true })), 0)
  t.is(helpPageKey(inkKey({ upArrow: true })), 0)
  t.is(helpPageKey(inkKey({ pageDown: true, eventType: 'release' })), 0)
  t.is(helpPageKey(inkKey({ pageDown: true, ctrl: true })), 0)
})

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
