import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import { BAR_TICKS } from '../song/song.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { advance, RATE, tap } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

const newBand = (undoNotes?: number) => {
  const band = new Band(
    RATE,
    undefined,
    undoNotes === undefined ? undefined : { undoNotes }
  )
  band.setTempo(120)
  band.song.metronome = false
  return band
}

/**
A one-bar drum loop of kick, snare, kick, snare on its own layer.
*/
const drumLoop = (band: Band) => {
  band.record()
  advance(band, 0.2)
  for (const key of ['z', 'x', 'z', 'x']) {
    tap(band, key)
    advance(band, 0.45)
  }

  band.record()
  band.record()
}

const padsOf = (band: Band, track = 0) =>
  band.song.tracks[track]!.layers.map((layer) =>
    layer.events.map((event) => event.pad)
  )

test('Ctrl+Y brings back taken-back notes newest first, and they can go again', (t) => {
  const band = newBand()
  drumLoop(band)
  band.undo()
  band.undo()
  t.deepEqual(padsOf(band), [['kick', 'snare']])
  t.is(band.looper.canBringBack, 2)
  band.bringBack()
  t.is(band.message, 'Brought back Kick')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick']])
  band.bringBack()
  t.is(band.message, 'Brought back Snare')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
  // What came back can be taken back again.
  band.undo()
  t.is(band.message, 'Took back Snare')
  band.bringBack()
  t.is(band.message, 'Brought back Snare')
})

test('with nothing taken back there is nothing to bring back', (t) => {
  const band = newBand()
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
  drumLoop(band)
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
})

test('recording a new note ends what can be brought back', (t) => {
  const band = newBand()
  drumLoop(band)
  band.undo()
  band.undoLayer()
  t.is(band.looper.canBringBack, 2)
  band.record()
  t.is(band.looper.state, 'overdub')
  advance(band, 0.1)
  tap(band, 'c')
  t.is(band.looper.canBringBack, 0)
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
})

test('a layer taken back comes back whole, and its notes go one at a time again', (t) => {
  const band = newBand()
  drumLoop(band)
  band.undo()
  band.undoLayer()
  t.deepEqual(padsOf(band), [])
  // The layer went last, so it comes back first, then the note.
  band.bringBack()
  t.is(band.message, 'Brought back a layer')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick']])
  band.bringBack()
  t.is(band.message, 'Brought back Snare')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
  band.undo()
  t.is(band.message, 'Took back Snare')
  band.undo()
  t.is(band.message, 'Took back Kick')
})

test('notes that emptied their layer bring the layer back with them', (t) => {
  const band = newBand()
  drumLoop(band)
  for (let index = 0; index < 4; index++) {
    band.undo()
  }

  t.deepEqual(padsOf(band), [])
  for (let index = 0; index < 4; index++) {
    band.bringBack()
  }

  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
})

test('with a budget of 0, Backspace takes whole layers and Ctrl+Y brings them back', (t) => {
  const band = newBand(0)
  drumLoop(band)
  band.undo()
  t.deepEqual(padsOf(band), [])
  band.bringBack()
  t.is(band.message, 'Brought back a layer')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
})

test('Ctrl+Y brings back only on the track picked, in the scene playing', (t) => {
  const band = newBand()
  drumLoop(band)
  band.undo()
  band.selectTrack(1)
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
  band.selectTrack(0)
  band.playStop()
  t.false(band.looper.running)
  band.addScene(false)
  band.goToScene(1)
  band.bringBack()
  t.is(band.message, 'Nothing to bring back on this track')
  band.goToScene(0)
  band.bringBack()
  t.is(band.message, 'Brought back Snare')
  t.deepEqual(padsOf(band), [['kick', 'snare', 'kick', 'snare']])
})

test('Ctrl+Y brings back, and never plays the Y note', (t) => {
  const band = newBand()
  // Y plays a note on the bass, chords and lead.
  band.selectTrack(1)
  const controls = new Controls({ band })
  let brought = 0
  band.bringBack = () => {
    brought++
    return undefined
  }

  const played: string[] = []
  const keyDown = band.keyDown.bind(band)
  band.keyDown = (key, ...rest) => {
    played.push(key)
    return keyDown(key, ...rest)
  }

  controls.handleInput('y', inkKey({ ctrl: true }))
  t.is(brought, 1)
  t.deepEqual(played, [])
  controls.handleInput('y', inkKey())
  t.is(brought, 1)
  t.deepEqual(played, ['y'])
  controls.dispose()
})

test('on the Layers screen Ctrl+Y brings back a deleted layer and picks it', (t) => {
  const band = newBand()
  drumLoop(band)
  band.record()
  advance(band, 0.1)
  tap(band, 'c')
  advance(band, 2)
  band.record()
  t.is(band.song.tracks[0]!.layers.length, 2)
  const controls = new Controls({ band })
  const press = (char: string, flags: Parameters<typeof inkKey>[0] = {}) => {
    controls.handleInput(char, inkKey(flags))
  }

  press(';')
  press('', { upArrow: true })
  press('', { delete: true, eventType: 'press' })
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Deleted layer 1 of 2; Ctrl+Y brings it back')
  press('', { downArrow: true })
  press('y', { ctrl: true })
  t.is(band.message, 'Brought back a layer')
  t.deepEqual(padsOf(band)[0], ['kick', 'snare', 'kick', 'snare'])
  t.is(controls.selectedLayer(), 0)
  controls.dispose()
})

test('on the Song and Scenes screens Ctrl+Y says what it brings back', (t) => {
  const band = newBand()
  const controls = new Controls({ band })
  controls.handleInput('k', inkKey())
  controls.handleInput('y', inkKey({ ctrl: true }))
  t.is(band.message, 'Ctrl+Y brings back notes and layers, not key changes')
  controls.handleInput('', inkKey({ escape: true }))
  controls.handleInput("'", inkKey())
  controls.handleInput('y', inkKey({ ctrl: true }))
  t.is(band.message, 'Ctrl+Y brings back notes and layers, not scenes')
  controls.dispose()
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

test.serial('the screen says what Ctrl+Y brought back', async (t) => {
  const band = newBand()
  drumLoop(band)
  band.playStop()
  const screen = new Screen(80, 24)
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
  input.press('\u{7F}')
  await wait(50)
  t.regex(screen.last, /Took back Snare/v)
  input.press('\u{19}')
  await wait(50)
  t.regex(screen.last, /Brought back Snare/v)
  input.press('\u{19}')
  await wait(50)
  t.regex(screen.last, /Nothing to bring back on this track/v)
  app.unmount()
})

test('Backspace takes back a clear, and Ctrl+Y clears again', (t) => {
  const band = new Band(RATE)
  band.song.loopTicks = BAR_TICKS
  band.song.tracks[1]!.layers = [
    {
      events: [{ tick: 0, length: 96, notes: [36], velocity: 0.8, cycle: -1 }],
    },
  ]
  band.selectTrack(1)
  const controls = new Controls({ band })
  const press = (input: string, flags: Parameters<typeof inkKey>[0] = {}) => {
    controls.handleInput(input, inkKey({ eventType: 'press', ...flags }))
  }

  press('\\')
  press('\\')
  t.is(band.message, 'Cleared bass; Backspace takes it back')
  t.is(band.trackState.layers.length, 0)
  press('\u{7F}', { backspace: true })
  t.is(band.message, 'Bass is back; Ctrl+Y clears it again')
  t.is(band.trackState.layers.length, 1)
  press('y', { ctrl: true })
  t.is(band.trackState.layers.length, 0)
  press('\u{7F}', { backspace: true })
  t.is(band.trackState.layers.length, 1)

  // | clears every track and the loop length; Backspace puts both back.
  press('|', { shift: true })
  press('|', { shift: true })
  t.is(band.song.loopTicks, 0)
  press('\u{7F}', { backspace: true })
  t.is(band.song.loopTicks, BAR_TICKS)
  t.is(band.trackState.layers.length, 1)
  t.is(band.message, 'The loop is back; Ctrl+Y clears it again')
  controls.dispose()
})

test('a clear waiting for its second press goes on any other key, notes too', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band })
  controls.handleInput('\\', inkKey({ eventType: 'press' }))
  t.regex(band.message ?? '', /Press \\ again/v)
  // A note played between the two presses drops the question.
  controls.handleInput('z', inkKey({ eventType: 'press' }))
  controls.handleInput('z', inkKey({ eventType: 'release' }))
  t.is(controls.getState().confirm, undefined)
  controls.handleInput('\\', inkKey({ eventType: 'press' }))
  t.regex(band.message ?? '', /Press \\ again/v)
  controls.dispose()
})
