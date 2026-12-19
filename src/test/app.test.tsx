import test from 'ava'
import { syncPart } from '@gfargo/tsoundkit/sync'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import App, {
  MIN_COLUMNS,
  MIN_ROWS,
  playFooter,
  recordHint,
  soundFooter,
  type AppProps,
} from '../ui/app.js'
import type { Looper } from '../song/looper.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { PADS } from '../drums/pads.js'
import { BAR_TICKS } from '../song/song.js'
import { advance, RATE } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const show = async (
  columns: number,
  rows: number,
  keys: string[] = [],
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
  for (const key of keys) {
    input.press(key)
    // Keys go in one at a time, each after the screen has caught up.
    // eslint-disable-next-line no-await-in-loop
    await wait(30)
  }

  const text = screen.last
  app.unmount()
  return { text, band }
}

const lines = (text: string) => text.split('\n')

test.serial('the main screen fits 80 by 24', async (t) => {
  const { text } = await show(80, 24)
  t.true(lines(text).length <= 24)
  t.true(lines(text).every((line) => [...line].length <= 80))
  for (const label of ['Drums', 'Bass', 'Chords', 'Lead', '? help']) {
    t.true(text.includes(label), `shows ${label}`)
  }
})

test.serial(
  'with --sync the header says who leads, at every width',
  async (t) => {
    const following = {
      part: () =>
        syncPart(
          { role: 'follower', apps: ['tdrums', 'tband'] },
          { self: 'tband', drop: 3, shorten: 4 }
        )!,
    }
    const wide = await show(100, 30, [], following)
    t.regex(
      lines(wide.text)[0]!,
      /96 BPM {2}sync: following tdrums {2}C minor/v
    )
    for (const [columns, rows] of [
      [80, 24],
      [60, 20],
      [MIN_COLUMNS, MIN_ROWS],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const { text } = await show(columns, rows, [], following)
      const header = lines(text)[0]!
      t.regex(header, /sync: follow/v, `at ${columns}`)
      t.true([...header].length <= columns)
    }

    const plain = await show(100, 30)
    t.notRegex(plain.text, /sync/v)
  }
)

/**
Draw the app for a band set up by the test, until `unmount`.
*/
const mount = (band: Band, sync?: AppProps['sync']) => {
  const screen = new Screen(100, 30)
  const app = render(<App band={band} sync={sync} />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: new Keys() as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  return {
    /**
    The header and the loop line, once the screen has caught up.
    */
    async top() {
      await wait(100)
      return lines(screen.last).slice(0, 2)
    },
    unmount() {
      app.unmount()
    },
  }
}

/**
A band at 120 BPM (a beat is half a second) with a one-bar kick.
*/
const kickLoop = () => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.looper.addLayer(
    0,
    [{ tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }],
    BAR_TICKS
  )
  return band
}

test.serial(
  "with --sync, play counts down the beats to the others' bar, then plays",
  async (t) => {
    const band = kickLoop()
    // The others' next bar is 1.2 s (2.4 beats) away.
    band.looper.barClock = {
      nextBar: () => band.engine.frame + 1.2 * RATE,
      nearestBar: () => undefined,
    }
    band.playStop()
    const { top, unmount } = mount(band, {
      part: () => ({ text: 'sync: following', drop: 3 }),
    })
    let [header, loop] = await top()
    t.regex(header!, /tBand {2}starts in 3 beats {2}120 BPM/v)
    t.notRegex(header!, /playing/v)
    t.regex(loop!, /starts on the next bar, in 3 beats/v)
    advance(band, 0.5)
    ;[header, loop] = await top()
    t.regex(header!, /starts in 2 beats/v)
    t.regex(loop!, /starts on the next bar, in 2 beats/v)
    advance(band, 0.5)
    ;[header, loop] = await top()
    t.regex(header!, /starts in 1 beat {2}/v)
    t.regex(loop!, /starts on the next bar, in 1 beat/v)
    // The first downbeat is heard: playing from the top.
    advance(band, 0.25)
    ;[header, loop] = await top()
    t.regex(header!, /tBand {2}▶ playing {2}120 BPM/v)
    t.regex(loop!, /bar 1\.1 of 1/v)
    t.notRegex(`${header!}${loop!}`, /beat|next bar/v)
    band.looper.stop()
    unmount()
  }
)

test.serial('playing on its own time never counts down', async (t) => {
  const band = kickLoop()
  band.playStop()
  // Play starts a moment after the press; nothing waits for a bar.
  t.true(band.looper.waiting(band.heard()))
  t.is(band.playWait(), undefined)
  const { top, unmount } = mount(band)
  const [header, loop] = await top()
  t.regex(header!, /tBand {2}▶ playing {2}120 BPM/v)
  t.regex(loop!, /bar 1\.1 of 1/v)
  t.notRegex(`${header!}${loop!}`, /beat|next bar|in \d/v)
  band.looper.stop()
  unmount()
})

test.serial('help mentions playing in time only with --sync', async (t) => {
  const part = () => ({ text: 'sync: leading', drop: 3 })
  const synced = await show(100, 30, ['?'], { part })
  t.regex(synced.text, /play starts on the next bar/v)
  const plain = await show(100, 30, ['?'])
  t.notRegex(plain.text, /the next bar/v)
})

test.serial('a small window asks for more room', async (t) => {
  const { text } = await show(50, 15)
  t.regex(text, /bigger window/v)
})

test.serial('keys open the sound and help screens', async (t) => {
  const sound = await show(80, 24, ['o'])
  t.regex(sound.text, /Pad: Kick/v)
  t.regex(sound.text, /Decay/v)
  const help = await show(80, 24, ['?'])
  t.regex(help.text, /Play/v)
  t.regex(help.text, /Loop/v)
  t.regex(help.text, /Drum pads/v)
  t.regex(help.text, /next screen \(⇧ back\)/v)
})

test('help names every drum pad key', (t) => {
  const drums = HELP_SECTIONS.find(([title]) => title === 'Drum pads')![1]
  const keys = drums.flatMap(([key]) => key.toLowerCase().split(' '))
  t.deepEqual(keys.toSorted(), PADS.map((pad) => pad.key).toSorted())
})

test.serial('Tab cycles the screens and leaves the track alone', (t) => {
  const order = ['play', 'sound', 'song', 'convert', 'layers', 'scenes']
  const views: string[] = []
  const band = new Band(RATE)
  const controls = new Controls({ band })
  for (let index = 0; index < 7; index++) {
    views.push(controls.getState().view)
    controls.handleInput('', inkKey({ tab: true }))
  }

  t.deepEqual(views, [...order, 'play'])
  t.is(band.track, 0)
})

test.serial('Shift+Tab cycles the screens back', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  const views: string[] = []
  for (let index = 0; index < 7; index++) {
    controls.handleInput('', inkKey({ tab: true, shift: true }))
    views.push(controls.getState().view)
  }

  t.deepEqual(views, [
    'scenes',
    'layers',
    'convert',
    'song',
    'sound',
    'play',
    'scenes',
  ])
})

test.serial('Tab from a screen reached by its letter carries on', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  controls.handleInput('k', inkKey())
  t.is(controls.getState().view, 'song')
  controls.handleInput('', inkKey({ tab: true }))
  t.is(controls.getState().view, 'convert')
  controls.handleInput('', inkKey({ escape: true }))
  t.is(controls.getState().view, 'play')
})

test.serial('1 to 4 still pick tracks, on any screen', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  for (const [n, view] of [
    ['2', 'play'],
    ['3', 'sound'],
    ['4', 'song'],
    ['1', 'convert'],
  ] as const) {
    while (controls.getState().view !== view) {
      controls.handleInput('', inkKey({ tab: true }))
    }

    controls.handleInput(n, inkKey())
    t.is(band.track, Number(n) - 1)
    t.is(controls.getState().view, view)
  }
})

test.serial('Tab does nothing while the song name is typed', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  controls.handleInput('k', inkKey())
  t.is(controls.getState().view, 'song')
  // Walk down the Song screen to the Name row and open it.
  for (
    let index = 0;
    index < 20 && controls.getState().naming === undefined;
    index++
  ) {
    controls.handleInput('', inkKey({ return: true }))
    if (controls.getState().naming === undefined) {
      controls.handleInput('', inkKey({ downArrow: true }))
    }
  }

  t.not(controls.getState().naming, undefined)

  controls.handleInput('', inkKey({ tab: true }))
  t.is(controls.getState().view, 'song')
  t.not(controls.getState().naming, undefined)
})

test.serial('track rows show M and S only while they are on', async (t) => {
  const quiet = await show(80, 24)
  const rows = lines(quiet.text).filter((line) => /^ {2}\d /v.test(line))
  t.is(rows.length, 4)
  t.true(rows.every((line) => !/[MS]$/v.test(line.trimEnd())))
  const muted = await show(80, 24, ['6'])
  t.true(muted.band.song.tracks[0]!.muted)
  t.regex(muted.text, /Drums .* M$/mv)
})

test.serial('Ctrl+Z stops the loop before suspending', (t) => {
  const band = new Band(RATE)
  let suspended = false
  const controls = new Controls({
    band,
    onSuspend() {
      t.false(band.looper.running)
      suspended = true
    },
  })
  band.playStop()
  t.true(band.looper.running)
  controls.handleInput('z', inkKey({ ctrl: true }))
  t.true(suspended)
})

test.serial('Backspace takes back a note and Delete a layer', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  const taken: string[] = []
  band.undo = () => {
    taken.push('note')
  }

  band.undoLayer = () => {
    taken.push('layer')
  }

  controls.handleInput('\u{7F}', inkKey({ backspace: true }))
  controls.handleInput('', inkKey({ delete: true }))
  controls.handleInput('\u{7F}', inkKey({ backspace: true, meta: true }))
  t.deepEqual(taken, ['note', 'layer', 'layer'])
})

test('the footer says what Enter does next', (t) => {
  const looper: Pick<Looper, 'state' | 'hasLoop'> = {
    state: 'stopped',
    hasLoop: false,
  }
  t.is(recordHint(looper), 'Enter rec')
  t.is(recordHint({ ...looper, state: 'armed' }), 'Enter cancel')
  t.is(recordHint({ ...looper, state: 'first' }), 'Enter close loop')
  t.is(recordHint({ state: 'overdub', hasLoop: true }), 'Enter stop rec')
  t.is(recordHint({ state: 'playing', hasLoop: true }), 'Enter overdub')
  t.is(recordHint({ state: 'stopped', hasLoop: true }), 'Enter overdub')
})

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [56, 18],
] as const) {
  test.serial(
    `at ${columns} by ${rows} the footer shows Enter's next step in full`,
    async (t) => {
      const armed = await show(columns, rows, ['\r'])
      t.is(armed.band.looper.state, 'armed')
      const footer = lines(armed.text.trimEnd()).at(-1)!
      t.true(footer.includes('Enter cancel'), `footer: ${footer}`)
      t.true(footer.trimEnd().endsWith('? help'), `footer: ${footer}`)
    }
  )
}

test('the play footer keeps its shape and fits at every width', (t) => {
  for (const room of [54, 58, 78, 82, 98]) {
    const shapes = new Set<string>()
    for (const state of [
      'stopped',
      'armed',
      'first',
      'playing',
      'overdub',
    ] as const) {
      const text = playFooter({ state, hasLoop: state !== 'first' }, room)
      t.true(text.length <= room, `${text} fits in ${room}`)
      t.true(text.endsWith('? help'))
      shapes.add(text.replace(/^Enter [ a-z]+? {2}(?=Space)/v, ''))
    }

    t.is(shapes.size, 1, `one shape at ${room}`)
  }
})

test.serial('chord keys show the chord name where it fits', async (t) => {
  const wide = await show(100, 30, ['3'])
  t.is(wide.band.track, 2)
  t.regex(wide.text, / A Cm7 +S Dm7b5 /v)
  t.regex(wide.text, / i7 +ii°7 /v)
  t.regex(wide.text, / Q Csus4 /v)
  const short = await show(100, 19, ['3'])
  t.regex(short.text, /Z i Cm +X ii° Ddim/v)
  t.notRegex(short.text, /Cm7/v)
  const narrow = await show(56, 18, ['3'])
  t.regex(narrow.text, /Z i +X ii°/v)
  t.notRegex(narrow.text, /Cm/v)
})

test.serial('a clear question stays until the next key', async (t) => {
  const band = new Band(RATE, undefined, { messageTime: 20 })
  const controls = new Controls({ band })
  controls.handleInput('\\', inkKey())
  t.regex(band.message ?? '', /again to clear the drums track/v)
  await wait(60)
  t.regex(band.message ?? '', /again to clear the drums track/v)
  t.is(controls.getState().confirm, 'track')
  // Another key drops the clear, and its question with it.
  controls.handleInput('', inkKey({ rightArrow: true }))
  t.is(controls.getState().confirm, undefined)
  t.is(band.message, undefined)
  controls.dispose()
})

test('the Sound footer always shows sections and reset, and fits', (t) => {
  for (const drums of [false, true]) {
    for (const room of [54, 58, 78, 98]) {
      const text = soundFooter(drums, room)
      t.true(text.length <= room, `${text} fits in ${room}`)
      t.true(text.includes('{ } section  L reset'))
      t.true(text.endsWith('Esc back'))
    }
  }

  t.true(soundFooter(true, 98).includes('P hear pad'))
})

test.serial(
  'the footer stays on the last line, help open or shut',
  async (t) => {
    for (const [columns, rows] of [
      [80, 24],
      [60, 20],
      [MIN_COLUMNS, MIN_ROWS],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const shut = await show(columns, rows)
      // eslint-disable-next-line no-await-in-loop
      const open = await show(columns, rows, ['?'])
      t.is(lines(shut.text).length, rows, `${columns}x${rows}`)
      t.is(lines(open.text).length, rows, `${columns}x${rows} help`)
      t.regex(lines(shut.text).at(-1)!, /help/v)
      t.regex(lines(open.text).at(-1)!, /closes help/v)
    }
  }
)

test.serial(
  'the Song screen says how many rows are out of sight',
  async (t) => {
    const { text } = await show(80, 18, ['k'])
    t.regex(text, /↓ \d+ more/v)
    t.false(text.includes('▶'))
  }
)

test.serial(
  'a long song name stays on its line on the Song screen',
  async (t) => {
    const screen = new Screen(60, 20)
    const input = new Keys()
    const band = new Band(RATE)
    band.song.name =
      'A very long song name that goes on and on past the edge of the window'
    const app = render(<App band={band} initialView="song" />, {
      stdout: screen as unknown as NodeJS.WriteStream,
      stdin: input as unknown as NodeJS.ReadStream,
      stderr: screen as unknown as NodeJS.WriteStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    })
    await wait(50)
    const shown = lines(screen.last)
    app.unmount()
    const title = shown.findIndex((line) => line.includes('Song A very long'))
    t.true(title > 0)
    t.regex(shown[title + 1]!, /^ {2}Key /v)
  }
)

test.serial(
  'a problem shows with ! until Esc, and is kept for the help',
  async (t) => {
    const screen = new Screen(80, 24)
    const input = new Keys()
    const band = new Band(RATE)
    band.problem('No sound: install SoX', { id: 'sound' })
    const app = render(<App band={band} />, {
      stdout: screen as unknown as NodeJS.WriteStream,
      stdin: input as unknown as NodeJS.ReadStream,
      stderr: screen as unknown as NodeJS.WriteStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    })
    await wait(50)
    t.regex(screen.last, /^ ! No sound: install SoX/mv)
    input.press('\u{1B}')
    await wait(80)
    t.notRegex(screen.last, /! No sound/v)
    app.unmount()
    // The help's notes list it still.
    t.deepEqual(band.recallProblems(), ['! No sound: install SoX'])
  }
)
