import test from 'ava'
import { Band } from '../band/band.js'
import type { EngineEvent } from '../engine/engine.js'
import { BAR_TICKS } from '../song/song.js'
import { LIBRARY } from '../sounds/library.js'
import { advance, RATE, tap } from './helpers.js'

const watch = (band: Band) => {
  const events: Array<{ frame: number; event: EngineEvent }> = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    events.push({ frame: band.engine.frame, event })
    apply(event)
  }

  return events
}

const newBand = () => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  return band
}

test('the first loop starts on the first note and closes to whole bars', (t) => {
  const band = newBand()
  band.record()
  t.is(band.looper.state, 'armed')
  advance(band, 0.3)
  for (const key of ['z', 'x', 'z', 'x']) {
    tap(band, key)
    advance(band, 0.45)
  }

  t.is(band.looper.state, 'first')
  band.record()
  t.is(band.looper.state, 'overdub')
  t.is(band.song.loopTicks, BAR_TICKS)
  const events = band.song.tracks[0]!.layers.flatMap((layer) => layer.events)
  t.deepEqual(
    events.map((event) => [event.pad, event.tick]),
    [
      ['kick', 0],
      ['snare', 96],
      ['kick', 192],
      ['snare', 288],
    ]
  )
})

test('a closed loop plays back on the beat', (t) => {
  const band = newBand()
  band.record()
  advance(band, 0.2)
  tap(band, 'z')
  advance(band, 0.45)
  tap(band, 'x')
  advance(band, 1.45)
  band.record()
  band.record()
  t.is(band.looper.state, 'playing')
  const events = watch(band)
  advance(band, 2.1)
  const hits = events.filter((each) => each.event.type === 'hit')
  t.true(hits.length >= 2)
  const beats = hits.map((each) => band.looper.tickAt(each.frame) % BAR_TICKS)
  t.deepEqual(beats.slice(0, 2), [0, 96])
})

test('overdubs add layers and undo takes the newest away', (t) => {
  const band = newBand()
  band.record()
  advance(band, 0.1)
  tap(band, 'z')
  advance(band, 1.8)
  band.record()
  band.selectTrack(1)
  advance(band, 0.2)
  tap(band, 'a', 0.3)
  advance(band, 2.2)
  band.record()
  const bass = band.song.tracks[1]!
  t.is(bass.layers.length, 1)
  t.deepEqual(bass.layers[0]!.events[0]!.notes, [48])
  band.undo()
  t.is(bass.layers.length, 0)
})

test('changing the tempo keeps the loop where it is', (t) => {
  const band = newBand()
  band.record()
  tap(band, 'z')
  advance(band, 1.9)
  band.record()
  advance(band, 0.5)
  const before = band.looper.tickAt(band.engine.frame)
  band.setTempo(90)
  const after = band.looper.tickAt(band.engine.frame)
  t.true(Math.abs(after - before) < 2)
})

test('a first note just after a click starts the loop on that click', (t) => {
  const band = newBand()
  band.record()
  const armed = band.looper.frameAt(0)
  // At 120 BPM a beat is half a second; play 40 ms late.
  advance(band, 0.54)
  tap(band, 'z')
  t.is(band.looper.state, 'first')
  t.true(Math.abs(band.looper.frameAt(0) - (armed + 0.5 * RATE)) < 2)
})

const strummed = () => {
  const band = newBand()
  band.selectTrack(2)
  const strum = LIBRARY.chords.find((sound) => sound.name === 'Strum')!
  band.setSound(strum)
  return band
}

const lastEvent = (
  events: Array<{ frame: number; event: EngineEvent }>,
  note: number
) =>
  events.findLast(
    (each) =>
      (each.event.type === 'noteOn' || each.event.type === 'noteOff') &&
      each.event.note === note
  )?.event.type

test('a quick tap on a strummed chord lets every note go', (t) => {
  const band = strummed()
  const events = watch(band)
  band.keyDown('z')
  advance(band, 0.01)
  band.keyUp('z')
  advance(band, 0.5)
  const notes = new Set<number>()
  for (const { event } of events) {
    if (event.type === 'noteOn') {
      notes.add(event.note)
    }
  }

  t.true(notes.size >= 3)
  for (const note of notes) {
    t.is(lastEvent(events, note), 'noteOff', `note ${note}`)
  }
})

test('a short strummed chord in a loop lets every note go on each pass', (t) => {
  const band = strummed()
  band.setTempo(200)
  band.record()
  advance(band, 0.2)
  band.keyDown('z')
  advance(band, 0.005)
  band.keyUp('z')
  advance(band, 1)
  band.record()
  band.record()
  t.is(band.looper.state, 'playing')
  const events = watch(band)
  advance(band, 3)
  const notes = new Set<number>()
  for (const { event } of events) {
    if (event.type === 'noteOn') {
      notes.add(event.note)
    }
  }

  t.true(notes.size >= 3)
  for (const note of notes) {
    t.is(lastEvent(events, note), 'noteOff', `note ${note}`)
  }
})

test('stopping during the first take keeps it as the loop', (t) => {
  const band = newBand()
  band.record()
  advance(band, 0.2)
  for (let index = 0; index < 6; index++) {
    tap(band, 'z')
    advance(band, 0.45)
  }

  t.is(band.looper.state, 'first')
  band.playStop()
  t.is(band.looper.state, 'stopped')
  t.is(band.song.loopTicks, 2 * BAR_TICKS)
  t.is(band.song.tracks[0]!.layers.length, 1)
  band.playStop()
  t.is(band.looper.state, 'playing')
  const events = watch(band)
  advance(band, 1)
  t.true(events.some((each) => each.event.type === 'hit'))
})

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
  band.song.tracks[track]!.layers.flatMap((layer) =>
    layer.events.map((event) => event.pad)
  )

test('Backspace takes back recorded notes one at a time, newest first', (t) => {
  const band = newBand()
  drumLoop(band)
  t.deepEqual(padsOf(band), ['kick', 'snare', 'kick', 'snare'])
  band.undo()
  t.is(band.message, 'Took back Snare')
  t.deepEqual(padsOf(band), ['kick', 'snare', 'kick'])
  band.undo()
  band.undo()
  band.undo()
  t.is(band.song.tracks[0]!.layers.length, 0)
  band.undo()
  t.is(band.message, 'Nothing to undo on this track')
})

test('taking back a note leaves other tracks alone', (t) => {
  const band = newBand()
  drumLoop(band)
  band.selectTrack(1)
  band.record()
  advance(band, 0.1)
  tap(band, 'a', 0.3)
  advance(band, 0.2)
  band.record()
  band.selectTrack(0)
  band.undo()
  t.deepEqual(padsOf(band), ['kick', 'snare', 'kick'])
  t.is(band.song.tracks[1]!.layers.length, 1)
  band.selectTrack(1)
  band.undo()
  t.is(band.message, 'Took back C3')
  t.is(band.song.tracks[1]!.layers.length, 0)
})

test('notes recorded in the pass being overdubbed can be taken back', (t) => {
  const band = newBand()
  drumLoop(band)
  band.record()
  t.is(band.looper.state, 'overdub')
  advance(band, 0.1)
  tap(band, 'c')
  band.undo()
  t.deepEqual(padsOf(band), ['kick', 'snare', 'kick', 'snare'])
  t.is(band.looper.state, 'overdub')
})

test('Delete and a used-up budget take back whole layers', (t) => {
  const band = new Band(RATE, undefined, { undoNotes: 2 })
  band.setTempo(120)
  band.song.metronome = false
  t.is(band.looper.undoNotes, 2)
  drumLoop(band)
  band.undo()
  band.undo()
  band.undo()
  t.regex(band.message ?? '', /last 2 notes/v)
  t.deepEqual(padsOf(band), ['kick', 'snare'])
  band.undoLayer()
  t.is(band.message, 'Took back the last layer')
  t.is(band.song.tracks[0]!.layers.length, 0)
})

test('layers not recorded here, or a budget of 0, go in one go', (t) => {
  const band = newBand()
  band.looper.addLayer(0, [
    { tick: 0, length: 10, velocity: 100, pad: 'kick', cycle: 0 },
    { tick: 96, length: 10, velocity: 100, pad: 'snare', cycle: 0 },
  ])
  band.undo()
  t.is(band.message, 'Took back the last layer')
  t.is(band.song.tracks[0]!.layers.length, 0)

  const off = new Band(RATE, undefined, { undoNotes: 0 })
  off.setTempo(120)
  off.song.metronome = false
  drumLoop(off)
  off.undo()
  t.is(off.song.tracks[0]!.layers.length, 0)
})

test('after the first loop closes, recording follows the track you pick', (t) => {
  const band = newBand()
  band.record()
  advance(band, 0.2)
  tap(band, 'z')
  advance(band, 1.8)
  band.record()
  t.is(band.looper.state, 'overdub')
  band.selectTrack(1)
  advance(band, 0.1)
  tap(band, 'z')
  advance(band, 2)
  t.is(band.looper.state, 'overdub')
  const bass = band.song.tracks[1]!.layers.flatMap((layer) => layer.events)
  t.is(bass.length, 1)
  // Enter now stops recording and the loop plays on.
  band.record()
  t.is(band.looper.state, 'playing')
  band.record()
  t.is(band.looper.state, 'overdub')
})

test('Capture makes what was played over the loop a layer', (t) => {
  const band = newBand()
  band.pressButton('capture')
  band.record()
  advance(band, 0.2)
  tap(band, 'z')
  advance(band, 1.9)
  band.record()
  band.record()
  t.is(band.looper.state, 'playing')
  const layers = () => band.song.tracks[0]!.layers
  const before = layers().length
  t.is(band.looper.capture(), 0)
  tap(band, 'x')
  advance(band, 0.5)
  tap(band, 'x')
  t.is(layers().length, before)
  band.pressButton('capture')
  t.is(layers().length, before + 1)
  const { events } = layers().at(-1)!
  t.deepEqual(
    events.map((event) => event.pad),
    ['snare', 'snare']
  )
  // It plays the next time round.
  const heard = watch(band)
  advance(band, 2.1)
  t.is(
    heard.filter(({ event }) => event.type === 'hit' && event.pad === 'snare')
      .length,
    2
  )
  band.pressButton('undo')
  t.is(layers().length, before)
})
