import { EventEmitter } from 'node:events'
import test from 'ava'
import { render, type Key } from 'ink'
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
import { syncStatus } from '../band/sync.js'
import type { Looper } from '../song/looper.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { PADS } from '../drums/pads.js'
import { RATE } from './helpers.js'

class Screen extends EventEmitter {
  isTTY = true
  last = ''
  constructor(
    readonly columns: number,
    readonly rows: number
  ) {
    super()
  }

  write = (frame: string): boolean => {
    this.last = frame
    return true
  }
}

class Keys extends EventEmitter {
  isTTY = true
  private pending: string | undefined
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  // Ink reads until the stream returns null, as Node's streams do.
  // eslint-disable-next-line @typescript-eslint/no-restricted-types
  read = (): string | null => {
    const data = this.pending
    this.pending = undefined
    return data ?? null
  }

  press(data: string): void {
    this.pending = data
    this.emit('readable')
  }
}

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
      status: (room: number) =>
        syncStatus({ role: 'follower', apps: ['tdrums', 'tband'] }).find(
          (text) => text.length <= room
        ) ?? 'sync: follow',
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

test.serial('help mentions playing in time only with --sync', async (t) => {
  const status = () => 'sync: leading'
  const synced = await show(100, 30, ['?'], { status })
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
  t.regex(help.text, /⇧Tab back/v)
})

test('help names every drum pad key', (t) => {
  const drums = HELP_SECTIONS.find(([title]) => title === 'Drum pads')![1]
  const keys = drums.flatMap(([key]) => key.toLowerCase().split(' '))
  t.deepEqual(keys.toSorted(), PADS.map((pad) => pad.key).toSorted())
})

test.serial('Tab moves to the next track', async (t) => {
  const { band } = await show(80, 24, ['\t'])
  t.is(band.track, 1)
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
  controls.handleInput('z', { ctrl: true } as Key)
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

  controls.handleInput('\u{7F}', { backspace: true } as Key)
  controls.handleInput('', { delete: true } as Key)
  controls.handleInput('\u{7F}', { backspace: true, meta: true } as Key)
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
  const short = await show(100, 20, ['3'])
  t.regex(short.text, /Z i Cm +X ii° Ddim/v)
  t.notRegex(short.text, /Cm7/v)
  const narrow = await show(56, 18, ['3'])
  t.regex(narrow.text, /Z i +X ii°/v)
  t.notRegex(narrow.text, /Cm/v)
})

test.serial('a clear question stays until the next key', async (t) => {
  const band = new Band(RATE, undefined, { messageTime: 20 })
  const controls = new Controls({ band })
  controls.handleInput('\\', {} as Key)
  t.regex(band.message ?? '', /again to clear the drums track/v)
  await wait(60)
  t.regex(band.message ?? '', /again to clear the drums track/v)
  t.is(controls.getState().confirm, 'track')
  // Another key drops the clear, and its question with it.
  controls.handleInput('', { rightArrow: true } as Key)
  t.is(controls.getState().confirm, undefined)
  t.is(band.message, undefined)
  controls.dispose()
})

test('the Sound footer always shows sections and reset, and fits', (t) => {
  for (const drums of [false, true]) {
    for (const room of [54, 58, 78, 98]) {
      const text = soundFooter(drums, room)
      t.true(text.length <= room, `${text} fits in ${room}`)
      t.true(text.includes('{ } section  l reset'))
      t.true(text.endsWith('Esc back'))
    }
  }

  t.true(soundFooter(true, 98).includes('p hear pad'))
})
