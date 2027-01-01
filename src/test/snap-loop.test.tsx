import test from 'ava'
import { inkKey } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import type { EngineEvent } from '../engine/engine.js'
import { BAR_TICKS, PPQ } from '../song/song.js'
import { Controls } from '../ui/controls.js'
import { advance, RATE, tap } from './helpers.js'

const newBand = (undoNotes?: number) => {
  const band = new Band(
    RATE,
    undefined,
    undoNotes === undefined ? undefined : { undoNotes }
  )
  band.setTempo(120)
  band.song.metronome = false
  band.song.quantize = 'off'
  return band
}

/**
A one-bar drum loop played a little off the beat, recorded with the grid
off: four hits, each a little early, one every 0.47 seconds at 120 bpm
(a beat is 0.5).
*/
const looseLoop = (band: Band) => {
  band.record()
  advance(band, 0.2)
  for (const key of ['z', 'x', 'z', 'x']) {
    tap(band, key)
    advance(band, 0.42)
  }

  band.record()
  band.record()
}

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

const ticksOf = (band: Band, track = 0) =>
  band.song.tracks[track]!.layers.flatMap((layer) =>
    layer.events.map((event) => event.tick)
  )

test('* snaps the track to the grid, Backspace puts it back and Ctrl+Y snaps again', (t) => {
  const band = newBand()
  looseLoop(band)
  const played = ticksOf(band)
  t.true(played.some((tick) => tick % PPQ !== 0))

  band.song.quantize = '1/4'
  band.snapTrack()
  t.is(band.message, 'Snapped 3 notes to 1/4; Backspace puts them back')
  const snapped = ticksOf(band)
  t.true(snapped.every((tick) => tick % PPQ === 0 && tick < BAR_TICKS))

  band.snapTrack()
  t.is(band.message, 'Every note on this track is on the 1/4 grid already')

  band.undo()
  t.is(band.message, 'Put 3 notes back where you played them')
  t.deepEqual(ticksOf(band), played)
  t.is(band.looper.canBringBack, 1)

  band.bringBack()
  t.is(band.message, 'Snapped 3 notes again')
  t.deepEqual(ticksOf(band), snapped)

  // The notes recorded before the snap come back after it.
  band.undo()
  band.undo()
  t.is(band.message, 'Took back Snare')
})

test('notes recorded after a snap are taken back before it', (t) => {
  const band = newBand()
  looseLoop(band)
  band.song.quantize = '1/4'
  band.snapTrack()
  band.record()
  advance(band, 0.1)
  tap(band, 'c')
  band.undo()
  t.is(band.message, 'Took back Hat')
  band.undo()
  t.is(band.message, 'Put 3 notes back where you played them')
})

test('* says what to do with no grid, and with nothing to snap', (t) => {
  const band = newBand()
  band.snapTrack()
  t.is(band.message, 'Nothing to snap on this track yet')
  looseLoop(band)
  band.snapTrack()
  t.is(band.message, 'Pick a grid with 8 first, then * snaps the track to it')
  band.song.quantize = '1/8'
  band.selectTrack(1)
  band.snapTrack()
  t.is(band.message, 'Nothing to snap on this track yet')
})

test('a snap moves only the track picked, and waits in its own scene', (t) => {
  const band = newBand()
  looseLoop(band)
  band.selectTrack(1)
  band.record()
  advance(band, 0.13)
  tap(band, 'z')
  advance(band, 0.1)
  band.playStop()
  const bass = ticksOf(band, 1)
  band.selectTrack(0)
  band.song.quantize = '1/4'
  band.snapTrack()
  t.deepEqual(ticksOf(band, 1), bass)

  band.addScene(false)
  band.goToScene(1)
  band.undo()
  t.not(band.message, 'Put 3 notes back where you played them')
  band.goToScene(0)
  band.undo()
  t.is(band.message, 'Put 3 notes back where you played them')
})

test('with a budget of 0, a snap says nothing of Backspace', (t) => {
  const band = newBand(0)
  looseLoop(band)
  band.song.quantize = '1/4'
  band.snapTrack()
  t.is(band.message, 'Snapped 3 notes to 1/4')
})

test('* snaps and 8 picks the grid', (t) => {
  const band = newBand()
  looseLoop(band)
  const controls = new Controls({ band })
  controls.handleInput('8', inkKey())
  t.is(band.song.quantize, '1/4')
  controls.handleInput('*', inkKey())
  t.regex(band.message ?? '', /^Snapped 3 notes to 1\/4/v)
  controls.handleInput('\u{7F}', inkKey({ backspace: true }))
  t.is(band.message, 'Put 3 notes back where you played them')
  controls.handleInput('8', inkKey({ shift: true }))
  t.regex(band.message ?? '', /^Snapped 3 notes to 1\/4/v)
  controls.dispose()
})

test('a note snapped past the playhead waits for the next pass', (t) => {
  const band = newBand()
  band.record()
  advance(band, 0.2)
  tap(band, 'z')
  advance(band, 0.37)
  tap(band, 'x') // About tick 80
  advance(band, 1.4)
  band.record()
  band.record()
  t.is(band.looper.state, 'playing')
  const snare = () =>
    band.song.tracks[0]!.layers[0]!.events.find((each) => each.pad === 'snare')!
  const played = snare().tick
  t.true(played > 48 && played < 96)
  // On into the next pass, just after the snare played and before the beat.
  const pass = Math.floor(band.looper.tickAt(band.engine.frame) / BAR_TICKS) + 1
  while (
    band.looper.tickAt(band.engine.frame) <
    pass * BAR_TICKS + played + 4
  ) {
    advance(band, 0.005)
  }

  const events = watch(band)
  band.song.quantize = '1/4'
  band.snapTrack()
  t.is(snare().tick, 96)
  advance(band, 3)
  const snares = events
    .filter(({ event }) => event.type === 'hit' && event.pad === 'snare')
    .map(({ frame }) => band.looper.tickAt(frame))
  t.true(snares.length > 0)
  // Not again in this pass: next on the beat in the one after, give or
  // take the block it lands in.
  const next = snares[0]! - (pass + 1) * BAR_TICKS
  t.true(next > 90 && next <= 96, String(next))
})

test('Quantise on a controller snaps the track, holding it moves the grid on, and Undo puts the notes back', (t) => {
  const band = newBand()
  looseLoop(band)
  const played = ticksOf(band)
  const { layers } = band.song.tracks[0]!
  const grid = () => band.song.quantize
  band.song.quantize = '1/4'
  band.pressButton('quantize')
  t.is(band.message, 'Snapped 3 notes to 1/4; Undo puts them back')
  t.is(band.song.quantize, '1/4')
  t.true(ticksOf(band).every((tick) => tick % PPQ === 0))
  band.pressButton('quantize')
  t.regex(band.message!, /on the 1\/4 grid already: hold Quantise/v)

  // From where they were played, not from where the first snap put them.
  band.holdQuantize()
  t.is(grid(), '1/8')
  t.regex(band.message!, /^Snapped \d notes? to 1\/8$/v)
  t.true(ticksOf(band).every((tick) => tick % (PPQ / 2) === 0))

  band.pressButton('undo')
  t.is(band.message, 'Put 3 notes back where you played them')
  t.deepEqual(ticksOf(band), played)
  t.is(band.song.tracks[0]!.layers.length, layers.length)
  // With the snap gone, Undo is the layer again.
  band.pressButton('undo')
  t.is(band.message, 'Took back the last layer')
  t.deepEqual(ticksOf(band), [])
})

test('Ctrl+Y after Undo took back a snap snaps again, though a clear came back before', (t) => {
  const band = newBand()
  looseLoop(band)
  band.song.quantize = '1/4'
  band.clearTrack()
  band.pressButton('undo')
  const loose = ticksOf(band)
  t.true(loose.length > 0)
  band.pressButton('quantize')
  const snapped = ticksOf(band)
  t.notDeepEqual(snapped, loose)
  band.pressButton('undo')
  t.deepEqual(ticksOf(band), loose)
  band.bringBack()
  t.deepEqual(ticksOf(band), snapped)
})

for (const clear of ['clearTrack', 'clearAll'] as const) {
  test(`Undo goes on from before a ${clear} that came back`, (t) => {
    const band = newBand()
    looseLoop(band)
    const loose = ticksOf(band)
    band.song.quantize = '1/4'
    band.pressButton('quantize')
    const snapped = ticksOf(band)
    t.notDeepEqual(snapped, loose)
    band[clear]()
    t.deepEqual(ticksOf(band), [])
    band.pressButton('undo')
    t.deepEqual(ticksOf(band), snapped)
    // The snap goes before the layer does.
    band.pressButton('undo')
    t.deepEqual(ticksOf(band), loose)
    // And Backspace takes back single notes, as it did.
    band.undo()
    t.is(ticksOf(band).length, loose.length - 1)
    t.regex(band.message ?? '', /Took back/v)
  })
}

test('Undo passes over a snap whose layer is gone', (t) => {
  const band = newBand()
  looseLoop(band)
  band.song.quantize = '1/4'
  band.pressButton('quantize')
  band.undoLayer()
  t.is(band.looper.undoEdit(0), undefined)
  // It counts again once the layer is back.
  band.bringBack()
  t.is(band.looper.undoEdit(0)?.events.length, 3)
})
