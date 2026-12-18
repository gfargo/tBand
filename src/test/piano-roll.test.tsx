import test from 'ava'
import { render } from 'ink'
import { render as renderTest } from 'ink-testing-library'
import React from 'react'
import { Band, DEFAULT_VELOCITY } from '../band/band.js'
import { parseKey, type Key } from '../music/theory.js'
import { BAR_TICKS, PPQ, type RecordedEvent } from '../song/song.js'
import App, { MIN_COLUMNS, MIN_ROWS, rollPlacement } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { APP_KEYS } from '../ui/keys.js'
import PianoRoll, {
  layoutPianoRoll,
  rollHeight,
  rollNotes,
  rollRows,
  type PianoRollProps,
  type RollNote,
} from '../ui/piano-roll.js'
import {
  BELOW_ROWS,
  nextRollSetting,
  placeRoll,
  type RollSetting,
} from '../ui/roll-layout.js'
import { RATE } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

type Cells = ReturnType<typeof layoutPianoRoll>

const text = (row: Cells[number]) => row.map((cell) => cell.char).join('')
const texts = (rows: Cells) => rows.map((row) => text(row))

const C_MINOR: Key = parseKey('C minor')!
const C_MAJOR: Key = parseKey('C major')!

const note = (
  row: number,
  tick: number,
  length: number,
  { newest = false, accent = false } = {}
): RollNote => ({ row, tick, length, newest, accent })

const roll = (props: Partial<PianoRollProps>) =>
  layoutPianoRoll({
    notes: [],
    rows: { kind: 'notes', key: C_MAJOR },
    loopTicks: BAR_TICKS,
    position: undefined,
    width: 22,
    height: 8,
    ...props,
  })

const C4 = 60
const D4 = 62

test('draws a row a semitone, a little past the notes, with their names', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ), note(D4, 2 * PPQ, PPQ / 2, { newest: true })],
  })
  // 16 cells after the names: four to a beat.
  t.deepEqual(texts(rows), [
    '      1               ',
    'D#4   │   ┊   ┊   ┊   ',
    'D4    │   ┊   ●━  ┊   ',
    'C#4   │   ┊   ┊   ┊   ',
    'C4    •───┊   ┊   ┊   ',
    'B3    │   ┊   ┊   ┊   ',
  ])
})

test('names notes as the key writes them, and dims the ones outside it', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ), note(63, PPQ, PPQ)],
    rows: { kind: 'notes', key: C_MINOR },
  })
  t.deepEqual(
    rows.slice(1).map((row) => row[0]!.char),
    ['E4', 'Eb4', 'D4', 'Db4', 'C4', 'B3']
  )
  // E and Db aren't in C minor; Eb and D are.
  t.true(rows[1]![0]!.dim)
  t.falsy(rows[2]![0]!.dim)
  t.falsy(rows[3]![0]!.dim)
  t.true(rows[4]![0]!.dim)
})

test('accents start with a diamond, and older layers draw lighter', (t) => {
  const [, row] = roll({
    notes: [
      note(C4, 0, PPQ, { accent: true }),
      note(C4, PPQ, PPQ, { newest: true, accent: true }),
    ],
    height: 2,
  })
  t.is(text(row!), 'C4    ♦───◆━━━┊   ┊   ')
  t.true(row![2]!.dim)
  t.true(row![6]!.bold)
})

test('a note past the loop end wraps round to its start', (t) => {
  const [, row] = roll({
    notes: [note(C4, 3 * PPQ + PPQ / 2, PPQ)],
    height: 2,
  })
  t.is(text(row!), 'C4    ──  ┊   ┊   ┊ •─')
})

test('drums get a row for each pad the loop uses, the kick at the bottom', (t) => {
  const hits = rollNotes(
    [
      {
        events: [
          { tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: -1 },
          { tick: PPQ, length: 0, velocity: 0.8, pad: 'snare', cycle: -1 },
          {
            tick: PPQ / 2,
            length: 0,
            velocity: 0.8,
            pad: 'closedHat',
            cycle: -1,
          },
        ],
      },
    ],
    DEFAULT_VELOCITY
  )
  const rows = roll({ notes: hits, rows: { kind: 'drums' } })
  t.deepEqual(texts(rows), [
    '      1               ',
    'Hat   │ ● ┊   ┊   ┊   ',
    'Snare │   ●   ┊   ┊   ',
    'Kick  ◆   ┊   ┊   ┊   ',
  ])
})

test('chord notes get a row each, and muted layers are left out', (t) => {
  const event = (
    notes: number[],
    tick: number,
    velocity = 0.8
  ): RecordedEvent => ({ tick, length: PPQ, velocity, notes, cycle: -1 })
  const notes = rollNotes(
    [
      { events: [event([60, 64, 67], 0)] },
      { events: [event([50], 0)], muted: true },
      { events: [event([72], PPQ, 1)] },
    ],
    DEFAULT_VELOCITY
  )
  t.deepEqual(notes, [
    { row: 60, tick: 0, length: PPQ, accent: false, newest: false },
    { row: 64, tick: 0, length: PPQ, accent: false, newest: false },
    { row: 67, tick: 0, length: PPQ, accent: false, newest: false },
    { row: 72, tick: PPQ, length: PPQ, accent: true, newest: true },
  ])
})

test('with more notes than rows, neighbouring notes share one', (t) => {
  const notes = [48, 52, 55, 60, 64, 67].map((midi, index) =>
    note(midi, index * 48, 48)
  )
  const rows = roll({ notes, height: 4 })
  t.deepEqual(
    rows.slice(1).map((row) => row[0]!.char),
    ['E4+', 'G3+', 'C3+']
  )
  t.deepEqual(rollRows(notes, 'notes', 3), [
    { low: 64, high: 67 },
    { low: 55, high: 60 },
    { low: 48, high: 52 },
  ])
  t.is(rollHeight(notes, 'notes', 30, 3), 1 + 22)
  t.is(rollHeight(notes, 'notes', 20, 3), 1 + 6)
  t.is(rollHeight(notes, 'notes', 5, 3), 5)
  t.is(rollHeight([], 'notes', 20, 3), 3)
})

test('the playhead moves along the bar numbers and leaves the rows alone', (t) => {
  const notes = [note(C4, 0, PPQ / 2)]
  const early = roll({ notes, position: 0.3, height: 3 })
  const later = roll({ notes, position: 0.4, height: 3 })
  t.is(text(early[0]!), '      1   ▼           ')
  t.is(text(later[0]!), '      1     ▼         ')
  t.deepEqual(early.slice(1), later.slice(1))
  // Recording, it shows red.
  const recording = roll({ notes, position: 0.3, recording: true, height: 3 })
  t.is(recording[0]![6 + 4]!.color, 'red')
})

test('the notes the loop is playing show in reverse video', (t) => {
  const notes = [note(C4, 0, PPQ), note(D4, 2 * PPQ, PPQ)]
  const rows = roll({ notes, position: 0.1, height: 3 })
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  const d4 = rows.find((row) => row[0]!.char === 'D4')!
  t.true(c4.slice(2).some((cell) => cell.inverse))
  t.false(d4.slice(2).some((cell) => cell.inverse))
})

test('held notes light up their names', (t) => {
  const rows = roll({ notes: [note(C4, 0, PPQ)], held: new Set([C4]) })
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  t.true(c4[0]!.inverse)
})

test('an empty roll shows its hint, and nothing past what fits', (t) => {
  const rows = roll({ loopTicks: 0, hint: 'Record a loop', height: 3 })
  t.deepEqual(texts(rows), [
    '      1               ',
    '       Record a loop  ',
    '      │   ┊   ┊   ┊   ',
  ])
  t.deepEqual(roll({ width: 9 }), [])
  t.deepEqual(roll({ height: 1 }), [])
})

test('the roll draws in its width', (t) => {
  const { lastFrame } = renderTest(
    <PianoRoll
      notes={[note(C4, 0, PPQ, { newest: true })]}
      rows={{ kind: 'notes', key: C_MAJOR }}
      loopTicks={BAR_TICKS * 2}
      position={0.25}
      width={40}
      height={5}
    />
  )
  const lines = (lastFrame() ?? '').split('\n')
  t.is(lines.length, 4)
  t.true(lines.every((line) => [...line].length <= 40))
  t.is(lines[0]!.trimEnd(), `      1       ▼${' '.repeat(7)}2`)
  t.regex(lines.join('\n'), /C4 {4}●━━━/v)
})

test('~ moves the roll below the keys, beside them, then hides it', (t) => {
  t.is(nextRollSetting('off'), 'below')
  t.is(nextRollSetting('below'), 'beside')
  t.is(nextRollSetting('beside'), 'off')
  t.true(APP_KEYS['roll']!.keys.some((key) => key.char === '`' && key.shift))
  const play = HELP_SECTIONS.find(([title]) => title === 'Play')![1]
  t.true(play.some(([keys]) => keys.endsWith('~')))
})

const fill = (most: number) => Math.min(most, 7)

// The play panel at 100×30, 80×24, 60×20 and 56×18: the window less the
// screen's padding, and less the rows above and below the panel.
test('below the keys, the roll takes the rows left, and the keys shrink to make room', (t) => {
  t.deepEqual(
    placeRoll({ setting: 'below', width: 98, height: 19, wanted: fill }),
    { kind: 'below', tallKeys: true, height: 7 }
  )
  t.deepEqual(
    placeRoll({ setting: 'below', width: 78, height: 13, wanted: fill }),
    { kind: 'below', tallKeys: false, height: 6 }
  )
  t.deepEqual(
    placeRoll({ setting: 'below', width: 58, height: 9, wanted: fill }),
    { kind: 'below', tallKeys: false, height: BELOW_ROWS }
  )
  t.deepEqual(
    placeRoll({ setting: 'below', width: 54, height: 7, wanted: fill }),
    { kind: 'hidden', tallKeys: false }
  )
  t.deepEqual(
    placeRoll({ setting: 'off', width: 98, height: 19, wanted: fill }),
    { kind: 'hidden', tallKeys: true }
  )
})

test('beside the keys, the roll gets the columns the keys leave, or goes below', (t) => {
  t.deepEqual(
    placeRoll({ setting: 'beside', width: 98, height: 19, wanted: fill }),
    { kind: 'beside', tallKeys: true, keysWidth: 51, width: 45, height: 7 }
  )
  t.deepEqual(
    placeRoll({ setting: 'beside', width: 78, height: 13, wanted: fill }),
    { kind: 'beside', tallKeys: true, keysWidth: 51, width: 25, height: 7 }
  )
  // Wide windows give the keys more room too.
  const wide = placeRoll({
    setting: 'beside',
    width: 158,
    height: 19,
    wanted: fill,
  })
  t.deepEqual(wide, {
    kind: 'beside',
    tallKeys: true,
    keysWidth: 7 * 12 + 2,
    width: 70,
    height: 7,
  })
  t.is(
    placeRoll({ setting: 'beside', width: 58, height: 9, wanted: fill }).kind,
    'below'
  )
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
A band with a two-bar loop: a bass line on the bass track.
*/
const withBass = () => {
  const band = new Band(RATE)
  band.song.metronome = false
  band.song.loopTicks = BAR_TICKS * 2
  band.looper.addLayer(
    1,
    [36, 39, 41, 43].map((midi, index) => ({
      tick: index * 2 * PPQ,
      length: PPQ,
      velocity: 0.8,
      notes: [midi],
      cycle: -1,
    }))
  )
  band.selectTrack(1)
  return band
}

const showPlay = async (
  columns: number,
  rows: number,
  keys: string[],
  band = withBass()
) => {
  const screen = new Screen(columns, rows)
  const input = new Keys()
  const app = render(<App band={band} />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: input as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await wait(50)
  const shown: Array<{ text: string; message: string | undefined }> = []
  for (const key of keys) {
    input.press(key)
    // eslint-disable-next-line no-await-in-loop
    await wait(40)
    shown.push({ text: screen.last, message: band.message })
  }

  app.unmount()
  return shown
}

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test.serial(
    `the roll fits ${columns} by ${rows}, below and beside the keys`,
    async (t) => {
      const [below, beside, off] = await showPlay(columns, rows, [
        '~',
        '~',
        '~',
      ])
      for (const { text: frame } of [below!, beside!, off!]) {
        const lines = frame.split('\n')
        t.true(lines.length <= rows)
        t.true(lines.every((line) => [...line].length <= columns))
      }

      const fits = rows > MIN_ROWS
      // The bass line's notes, newest layer: ● and ━ show only in the roll.
      t.is(below!.text.includes('●━'), fits)
      t.is(
        below!.message,
        fits
          ? 'Piano roll below the keys'
          : 'No room for the piano roll: make the window taller'
      )
      t.is(beside!.text.includes('●━'), fits)
      t.is(
        beside!.message,
        columns >= 80
          ? 'Piano roll beside the keys'
          : fits
            ? 'Piano roll below the keys: no room beside them'
            : 'No room for the piano roll: make the window taller'
      )
      t.false(off!.text.includes('●━'))
      t.is(off!.message, 'Piano roll hidden')
    }
  )
}

test.serial(
  'the roll follows the selected track, and says when it has nothing',
  async (t) => {
    const [, drums] = await showPlay(100, 30, ['~', '1'])
    t.regex(drums!.text, /Nothing on drums yet/v)
    const fresh = new Band(RATE)
    const [empty] = await showPlay(100, 30, ['~'], fresh)
    t.regex(empty!.text, /Record a loop to see its notes here/v)
  }
)

test('the roll is placed for the window, with the selected track’s notes', (t) => {
  const band = withBass()
  t.is(rollPlacement(band, 'below', 100, 30).kind, 'below')
  t.is(rollPlacement(band, 'beside', 60, 20).kind, 'below')
  t.is(rollPlacement(band, 'below', 56, 18).kind, 'hidden')
  // Four notes, a semitone each side between C2 and G2: 10 rows and the
  // bar numbers.
  const placed = rollPlacement(band, 'beside', 100, 30)
  t.is(placed.kind === 'beside' && placed.height, 1 + 10)
})

test('plain ` leaves the roll alone, and ~ types while a name is typed', (t) => {
  const band = withBass()
  const controls = new Controls({ band, initialRoll: 'off' })
  controls.handleInput('`', inkKey())
  controls.handleInput('`', inkKey())
  t.is(controls.getState().roll, 'off')
  controls.handleInput('~', inkKey({ shift: true }))
  t.is(controls.getState().roll, 'below')
  controls.set({ naming: '' })
  controls.handleInput('~', inkKey({ shift: true }))
  t.is(controls.getState().naming, '~')
  t.is(controls.getState().roll, 'below')
  controls.dispose()
})

test('Controls says where the roll went for the window it was given', (t) => {
  const band = withBass()
  const asked: Array<[RollSetting, number]> = []
  const controls = new Controls({
    band,
    placeRoll(setting, room) {
      asked.push([setting, room.width])
      return 'below'
    },
  })
  controls.setRoom({ width: 70, height: 22 })
  controls.handleInput('~', inkKey({ shift: true }))
  controls.handleInput('~', inkKey({ shift: true }))
  t.deepEqual(asked, [
    ['below', 70],
    ['beside', 70],
  ])
  t.is(band.message, 'Piano roll below the keys: no room beside them')
  controls.dispose()
})

test('held notes on the selected track are the ones the roll lights', (t) => {
  const band = withBass()
  band.keyDown('z')
  t.deepEqual([...band.heldNotes()], [36])
  band.selectTrack(3)
  t.deepEqual([...band.heldNotes()], [])
  band.releaseAll()
})

test('~ hands each new roll place on, to be kept for next time', (t) => {
  const kept: RollSetting[] = []
  const controls = new Controls({
    band: withBass(),
    initialRoll: 'below',
    onRoll(setting) {
      kept.push(setting)
    },
  })
  controls.handleInput('~', inkKey({ shift: true }))
  controls.handleInput('~', inkKey({ shift: true }))
  t.deepEqual(kept, ['beside', 'off'])
  controls.dispose()
})
