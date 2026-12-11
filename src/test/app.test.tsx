import { EventEmitter } from 'node:events'
import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import App from '../ui/app.js'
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

const show = async (columns: number, rows: number, keys: string[] = []) => {
  const screen = new Screen(columns, rows)
  const input = new Keys()
  const band = new Band(RATE)
  const app = render(<App band={band} />, {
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
})

test.serial('Tab moves to the next track', async (t) => {
  const { band } = await show(80, 24, ['\t'])
  t.is(band.track, 1)
})
