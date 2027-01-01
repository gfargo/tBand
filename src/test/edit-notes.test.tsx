import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { delay, inkKey, plain } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { BAR_TICKS, PPQ, type Layer, type RecordedEvent } from '../song/song.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { advance, RATE, tap } from './helpers.js'

const CHORDS = 2

const event = (
  tick: number,
  what: Pick<RecordedEvent, 'notes' | 'pad'>,
  length = PPQ
): RecordedEvent => ({
  tick,
  length: what.pad === undefined ? length : 0,
  velocity: 0.8,
  cycle: -1,
  ...what,
})

/**
A band with a one-bar loop: chords on C and F, and a kick and a snare.
*/
const newBand = () => {
  const band = new Band(RATE)
  band.song.metronome = false
  band.song.quantize = '1/16'
  band.looper.addLayer(
    0,
    [event(0, { pad: 'kick' }), event(PPQ, { pad: 'snare' })],
    BAR_TICKS
  )
  band.looper.addLayer(CHORDS, [
    event(0, { notes: [60, 64, 67] }),
    event(PPQ * 2, { notes: [65, 69, 72] }),
  ])
  band.selectTrack(CHORDS)
  return band
}

const shown = (layers: readonly Layer[]): string[] =>
  layers.map((layer) =>
    layer.events
      .map(({ tick, notes, pad }) => `${tick / PPQ}:${pad ?? notes!.join('+')}`)
      .join(' ')
  )

const press = (band: Band, name: string, shift = false) =>
  band.editKey(name.length === 1 ? { char: name, shift } : { name, shift })

test('a chord is one note to edit: it moves, transposes and is copied whole', (t) => {
  const band = newBand()
  const { layers } = band.trackState
  const before = shown(layers)
  band.editNotes()
  t.is(band.message, 'Note 1 of 2: C4 E4 G4 at bar 1 beat 1, 1 beat long')
  press(band, 'up')
  t.deepEqual(shown(layers), ['0:61+65+68 2:65+69+72'])
  press(band, 'down', true)
  t.deepEqual(shown(layers), ['0:49+53+56 2:65+69+72'])
  press(band, '.')
  t.deepEqual(shown(layers), ['0.25:49+53+56 2:65+69+72'])
  press(band, 'i')
  t.deepEqual(shown(layers), ['0.25:49+53+56 2:65+69+72 1.25:49+53+56'])
  t.is(band.editor.pickedNotes.length, 1)
  press(band, 'delete')
  press(band, 'tab')
  press(band, 'up')
  t.deepEqual(shown(layers), ['0.25:50+54+57 2:66+70+73'])

  // Every edit back, one a press, though the layer wasn't recorded here.
  for (let count = 0; count < 6; count++) {
    press(band, 'u')
  }

  t.deepEqual(shown(layers), before)
  press(band, 'u')
  t.is(band.message, 'Nothing to undo')
  t.deepEqual(shown(layers), before)
  for (let count = 0; count < 6; count++) {
    press(band, 'y')
  }

  t.deepEqual(shown(layers), ['0.25:50+54+57 2:66+70+73'])
})

test('a chord stops going up with its highest note', (t) => {
  const band = newBand()
  band.trackState.layers[0]!.events = [event(0, { notes: [115, 119, 126] })]
  band.editNotes()
  press(band, 'up')
  press(band, 'up')
  t.deepEqual(shown(band.trackState.layers), ['0:116+120+127'])
  t.regex(band.message ?? '', /can't go higher/v)
})

test('on the drums, up and down go through the pads', (t) => {
  const band = newBand()
  band.selectTrack(0)
  band.editNotes()
  t.regex(band.message ?? '', /^Note 1 of 2: Kick at bar 1 beat 1/v)
  press(band, 'up')
  t.deepEqual(shown(band.trackState.layers), ['0:snare 1:snare'])
  press(band, 'down')
  press(band, 'down')
  t.regex(band.message ?? '', /Kick can't go lower/v)
  press(band, ']')
  t.is(band.trackState.layers[0]!.events[0]!.length, 0)
})

test('removing every note takes the layer, and both come back', (t) => {
  const band = newBand()
  const { layers } = band.trackState
  const before = shown(layers)
  band.looper.addLayer(CHORDS, [event(PPQ, { notes: [70] })])
  band.editNotes()
  press(band, 'tab')
  press(band, 'delete')
  t.is(layers.length, 0)
  press(band, 'u')
  t.deepEqual(shown(layers), [...before, '1:70'])
  band.bringBack()
  t.is(layers.length, 0)
  t.regex(band.message ?? '', /^Changed 3 notes again/v)
  band.undo()
  t.is(band.message, 'Brought back 3 notes you removed')
  t.deepEqual(shown(layers), [...before, '1:70'])
})

test('Backspace takes back an edit, then goes on with the notes recorded', (t) => {
  const band = new Band(RATE)
  band.song.metronome = false
  band.record()
  advance(band, 0.2)
  for (const key of ['z', 'x', 'z']) {
    tap(band, key)
    advance(band, 0.5)
  }

  band.record()
  band.record()
  const count = () =>
    band.trackState.layers.reduce((sum, { events }) => sum + events.length, 0)
  t.is(count(), 3)
  band.editNotes()
  press(band, 'delete')
  t.is(count(), 2)
  band.undo()
  t.is(count(), 3)
  band.undo()
  band.undo()
  band.undo()
  t.is(count(), 0)
})

test('an edit taken back after a change of key goes back in the new key', (t) => {
  const band = newBand()
  const { layers } = band.trackState
  band.editNotes()
  press(band, 'up')
  band.looper.mapNotes(CHORDS, (notes) => notes.map((note) => note + 2))
  press(band, 'u')
  t.deepEqual(shown(layers), ['0:62+66+69 2:67+71+74'])
})

test('a note moved ahead of the playhead waits for the next pass', (t) => {
  const band = newBand()
  band.setTempo(120)
  band.looper.play()
  advance(band, 0.1)
  band.editNotes()
  press(band, '.')
  t.is(band.trackState.layers[0]!.events[0]!.cycle, 0)
  t.is(band.trackState.layers[0]!.events[1]!.cycle, -1)
})

test('Ctrl+E puts the track on the roll with the editor keys first, and other screens end it', async (t) => {
  const band = newBand()
  const controls = new Controls({ band })
  controls.handleInput('e', inkKey({ ctrl: true }))
  t.true(band.editor.active)
  // U plays a note and Tab changes screen otherwise.
  controls.handleInput('\t', inkKey({ tab: true }))
  t.is(controls.getState().view, 'play')
  t.is(band.editor.pickedNotes.length, 2)
  controls.handleInput('1', inkKey({}))
  t.true(band.editor.active)
  t.is(band.editor.pickedNotes.length, 1)
  // A controller's Undo and Ctrl+Y work on the edits while there are any.
  const before = shown(band.trackState.layers)
  controls.handleInput('', inkKey({ upArrow: true }))
  const edited = shown(band.trackState.layers)
  t.notDeepEqual(edited, before)
  band.pressButton('undo')
  t.deepEqual(shown(band.trackState.layers), before)
  controls.handleInput('y', inkKey({ ctrl: true }))
  t.deepEqual(shown(band.trackState.layers), edited)
  controls.handleInput('o', inkKey({}))
  t.is(controls.getState().view, 'sound')
  t.false(band.editor.active)
  controls.dispose()

  band.selectTrack(CHORDS)
  const app = render(<App band={band} />)
  await delay(20)
  app.stdin.write('\u{5}')
  await delay(30)
  const screen = plain(app.lastFrame())
  t.log(screen)
  t.regex(screen, /↑↓ pitch/v)
  t.regex(screen, /C4 +●━/v)
  app.stdin.write('\u{1B}')
  await delay(80)
  t.false(band.editor.active)
  app.unmount()
})

test('a track with nothing recorded says so', (t) => {
  const band = newBand()
  band.selectTrack(1)
  band.editNotes()
  t.is(band.message, 'There are no notes to edit yet')
  t.false(band.editor.active)
})
