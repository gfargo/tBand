import { EventEmitter } from 'node:events'
import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { APP_RENDER_OPTIONS as RENDER_OPTIONS } from '@gfargo/tsoundkit/start'
import { delay, FakeKeys } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { BAR_TICKS, newSong, type Song } from '../song/song.js'
import App from '../ui/app.js'
import type { RollSetting } from '../ui/roll-layout.js'
import { advance, RATE } from './helpers.js'

/**
About how long Ink holds a frame back to draw the latest one, in ms.
*/
const FRAME_HELD = 33

const ESCAPE = '\u{1B}'
const BELL = '\u{7}'

/**
The last character of a control sequence.
*/
const isFinal = (character: string): boolean =>
  character >= '@' && character <= '~'

/**
Wait until the terminal has been written to and then left alone for a moment
(the screen has settled), rather than for a fixed time a slow machine might
not make.
*/
const settle = async (terminal: Terminal, quiet = 30, limit = 3000) => {
  let last = -1
  let still = 0
  // Counted in the waits asked for, not by the clock: on a busy machine
  // every timer is late, and a deadline on the clock would run out before
  // the screen has had its turn.
  for (let waited = 0; waited < limit; waited += 10) {
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
    if (terminal.written > 0 && terminal.written === last) {
      still += 10
      if (still >= quiet) {
        return
      }
    } else {
      last = terminal.written
      still = 0
    }
  }
}

/**
A small terminal: keeps a grid of characters and follows the cursor moves
and erases Ink writes, so a frame drawn line by line can be read back.
Colours are left out.
*/
class Terminal extends EventEmitter {
  isTTY = true
  /**
  Characters written so far.
  */
  written = 0
  private readonly grid: string[][]
  private row = 0
  private column = 0

  constructor(
    readonly columns: number,
    readonly rows: number
  ) {
    super()
    this.grid = Array.from({ length: rows }, () => this.blank())
  }

  write = (data: string): boolean => {
    this.written += data.length
    const characters = [...data]
    let index = 0
    while (index < characters.length) {
      const character = characters[index]!
      const next = characters[index + 1]
      if (character !== ESCAPE) {
        this.print(character)
        index++
      } else if (next === '[') {
        // A control sequence: parameters, then a letter that says what to do.
        let end = index + 2
        while (end < characters.length && !isFinal(characters[end]!)) {
          end++
        }

        this.control(
          characters.slice(index + 2, end).join(''),
          characters[end] ?? ''
        )
        index = end + 1
      } else if (next === ']') {
        // A title or a link, up to the bell.
        const end = characters.indexOf(BELL, index)
        index = end === -1 ? characters.length : end + 1
      } else {
        index += 2
      }
    }

    return true
  }

  /**
  What the screen shows, without trailing spaces.
  */
  text(): string {
    return this.grid.map((line) => line.join('').trimEnd()).join('\n')
  }

  private blank(): string[] {
    return Array.from({ length: this.columns }, () => ' ')
  }

  private print(character: string): void {
    if (character === '\r') {
      this.column = 0
    } else if (character === '\n') {
      // A terminal turns a line feed from a program into a new line.
      this.column = 0
      this.row = Math.min(this.rows - 1, this.row + 1)
    } else if (this.column < this.columns) {
      this.grid[this.row]![this.column] = character
      this.column++
    }
  }

  private control(parameters: string, command: string): void {
    // Private modes (the cursor's look, the alternate screen, the keyboard)
    // change nothing on the grid.
    if (/^[<=>?]/v.test(parameters)) {
      return
    }

    const numbers = parameters.split(';').map(Number)
    const count = Math.max(1, numbers[0] ?? 1)
    switch (command) {
      case 'A': {
        this.row = Math.max(0, this.row - count)
        break
      }

      case 'B': {
        this.row = Math.min(this.rows - 1, this.row + count)
        break
      }

      case 'E': {
        this.row = Math.min(this.rows - 1, this.row + count)
        this.column = 0
        break
      }

      case 'G': {
        this.column = count - 1
        break
      }

      case 'H': {
        this.row = count - 1
        this.column = Math.max(1, numbers[1] ?? 1) - 1
        break
      }

      case 'J': {
        for (let row = this.row + 1; row < this.rows; row++) {
          this.grid[row] = this.blank()
        }

        this.eraseLine(this.column)
        break
      }

      case 'K': {
        this.eraseLine(numbers[0] === 2 ? 0 : this.column)
        break
      }

      default: {
        // Colours.
        break
      }
    }
  }

  private eraseLine(from: number): void {
    const line = this.grid[this.row]!
    for (let column = from; column < this.columns; column++) {
      line[column] = ' '
    }
  }
}

const looping = (): Song => {
  const song = newSong()
  song.loopTicks = BAR_TICKS * 2
  const step = BAR_TICKS / 8
  song.tracks[0]!.layers = [
    {
      events: Array.from({ length: 16 }, (_, index) => ({
        tick: index * step,
        length: 0,
        velocity: 0.9,
        pad: index % 4 === 2 ? ('snare' as const) : ('kick' as const),
        cycle: -1,
      })),
    },
  ]
  song.tracks[3]!.layers = [
    {
      events: [0, 3, 6, 9].map((index) => ({
        tick: index * step,
        length: step,
        velocity: 0.8,
        notes: [72 + index],
        cycle: -1,
      })),
    },
  ]
  return song
}

/**
Play a loop for a second, with the playhead, loop bar and meters moving
every frame, then stop and let it fall quiet. Returns how much was written
while it played, and the screen it ends on.
*/
const play = async (
  columns: number,
  rows: number,
  incrementalRendering: boolean,
  roll: RollSetting = 'off'
): Promise<{ written: number; screen: string; band: Band }> => {
  const band = new Band(RATE, looping())
  // The lead's notes, for the roll.
  band.selectTrack(3)
  const terminal = new Terminal(columns, rows)
  const app = render(<App band={band} initialRoll={roll} />, {
    ...RENDER_OPTIONS,
    incrementalRendering,
    stdout: terminal as unknown as NodeJS.WriteStream,
    stdin: new FakeKeys() as unknown as NodeJS.ReadStream,
    stderr: terminal as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    // Draw as in a terminal, in CI too.
    interactive: true,
  })
  try {
    await settle(terminal)
    const before = terminal.written
    band.looper.play()
    for (let frame = 0; frame < 20; frame++) {
      advance(band, 0.05)
      band.changed()
      // One frame at a time: wait until this one has been drawn, and the
      // screen is quiet for longer than Ink holds a frame back, before the
      // next change. A busy machine then can't fold two frames into one and
      // write less than the other way of drawing would.
      // eslint-disable-next-line no-await-in-loop
      await settle(terminal, FRAME_HELD * 2)
    }

    const written = terminal.written - before
    band.looper.stop()
    advance(band, 3)
    band.changed()
    await settle(terminal)
    return { written, screen: terminal.text(), band }
  } finally {
    app.unmount()
  }
}

/**
The screen a band draws in one go on a clean terminal.
*/
const drawOnce = async (
  columns: number,
  rows: number,
  band: Band,
  roll: RollSetting = 'off'
): Promise<string> => {
  const terminal = new Terminal(columns, rows)
  const app = render(<App band={band} initialRoll={roll} />, {
    ...RENDER_OPTIONS,
    stdout: terminal as unknown as NodeJS.WriteStream,
    stdin: new FakeKeys() as unknown as NodeJS.ReadStream,
    stderr: terminal as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    // Draw as in a terminal, in CI too.
    interactive: true,
  })
  await settle(terminal)
  app.unmount()
  return terminal.text()
}

for (const [columns, rows] of [
  [100, 30],
  [60, 20],
] as const) {
  test(`redrawing only the lines that change writes less and ends on the same screen (${columns}×${rows})`, async (t) => {
    t.true(RENDER_OPTIONS.incrementalRendering)
    const changed = await play(columns, rows, true)
    const full = await play(columns, rows, false)
    t.true(
      changed.written < full.written / 3,
      `${changed.written} characters against ${full.written}`
    )
    t.regex(changed.screen, /stopped/v)
    t.is(changed.screen, await drawOnce(columns, rows, changed.band))
  })
}

test.serial(
  'the piano roll adds little to each redraw while the loop plays',
  async (t) => {
    const without = await play(100, 30, true, 'off')
    const below = await play(100, 30, true, 'below')
    const beside = await play(100, 30, true, 'beside')
    // The playhead moves along the roll's bar numbers alone, so its rows are
    // written again only as notes start and stop (a playhead line down every
    // row would write about three times as much).
    for (const shown of [below, beside]) {
      t.true(
        shown.written < without.written * 1.5,
        `${shown.written} characters against ${without.written}`
      )
    }

    t.regex(below.screen, /●━/v)
    t.regex(beside.screen, /●━/v)
    t.is(below.screen, await drawOnce(100, 30, below.band, 'below'))
    t.is(beside.screen, await drawOnce(100, 30, beside.band, 'beside'))
  }
)
