import test from 'ava'
import { Band } from '../band/band.js'
import { songToMidi } from '../song/export.js'
import {
  BAR_TICKS,
  MAX_SWING,
  MIN_SWING,
  newSong,
  parseSong,
  serializeSong,
  swingTick,
  unswingTick,
  type RecordedEvent,
} from '../song/song.js'
import { SONG_ITEMS } from '../ui/song-items.js'
import { advance, RATE, tap } from './helpers.js'
import { parseMidi } from './midi-file.js'

const hit = (tick: number): RecordedEvent => ({
  tick,
  length: 0,
  velocity: 0.8,
  pad: 'closedHat',
  cycle: -1,
})

test('swing moves each off-beat sixteenth later and leaves the beats alone', (t) => {
  // Straight: nothing moves.
  for (const tick of [0, 24, 48, 72, 96]) {
    t.is(swingTick(tick, MIN_SWING), tick)
  }

  // 75: the second sixteenth of each eighth moves from 24 to 36 ticks in.
  t.is(swingTick(24, 75), 36)
  t.is(swingTick(72, 75), 84)
  t.is(swingTick(24 + BAR_TICKS, 75), 36 + BAR_TICKS)
  // About a triplet at 66.
  t.true(Math.abs(swingTick(24, 66) - 31.68) < 1e-9)
  // The beats and eighths stay where they are.
  for (const tick of [0, 48, 96, 144, BAR_TICKS]) {
    t.is(swingTick(tick, 75), tick)
  }

  // Ticks between move in proportion and keep their order.
  let last = -1
  for (let tick = 0; tick <= 96; tick++) {
    const swung = swingTick(tick, 70)
    t.true(swung > last)
    last = swung
  }
})

test('unswinging gives back the tick that was swung', (t) => {
  for (const swing of [55, 62.5, 66, MAX_SWING]) {
    for (let tick = 0; tick < BAR_TICKS; tick += 7) {
      const swung = swingTick(tick, swing)
      t.true(Math.abs(unswingTick(swung, swing) - tick) < 1e-9)
    }
  }
})

test('a swing out of range is held to it', (t) => {
  t.is(swingTick(24, 90), swingTick(24, MAX_SWING))
})

test('a song keeps its swing, and an old song plays straight', (t) => {
  const song = { ...newSong(), swing: 62 }
  t.is(parseSong(serializeSong(song)).swing, 62)
  t.is(parseSong('{"app":"tband"}').swing, MIN_SWING)
  t.is(parseSong('{"app":"tband","swing":99}').swing, MAX_SWING)
  t.is(parseSong('{"app":"tband","swing":10}').swing, MIN_SWING)
})

const playHats = (swing: number) => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.song.swing = swing
  band.song.loopTicks = BAR_TICKS
  band.song.tracks[0]!.layers = [
    { events: [hit(0), hit(24), hit(48), hit(72)] },
  ]
  // Where each hit is put on the engine's clock, to the frame.
  const heard: number[] = []
  const schedule = band.engine.schedule.bind(band.engine)
  band.engine.schedule = (frame, event) => {
    if (event.type === 'hit') {
      heard.push(band.looper.tickAt(frame) % BAR_TICKS)
    }

    schedule(frame, event)
  }

  band.playStop()
  advance(band, 0.5)
  return heard.slice(0, 4)
}

test('the loop plays the off-beat sixteenths late with swing', (t) => {
  const straight = playHats(MIN_SWING)
  const swung = playHats(75)
  t.is(straight.length, 4)
  t.is(swung.length, 4)
  // Within a frame of the tick each should play on.
  const near = (actual: number[], expected: number[]) =>
    actual.every((tick, index) => Math.abs(tick - expected[index]!) < 1)
  t.true(near(straight, [0, 24, 48, 72]), straight.join(' '))
  t.true(near(swung, [0, 36, 48, 84]), swung.join(' '))
})

test('a note played on the swung sixteenth records on the sixteenth', (t) => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.song.loopTicks = BAR_TICKS
  band.song.tracks[0]!.layers = [{ events: [{ ...hit(0), pad: 'kick' }] }]
  band.setSwing(75)
  band.playStop()
  band.record()
  // At 120 BPM a tick is 1/192 of a second: play 38 ticks in, just after
  // the swung sixteenth sounds (36), give or take what the first block
  // took. Played straight, that would snap to the eighth (48).
  const start = band.looper.tickAt(band.engine.frame)
  advance(band, (38 - start) / 192)
  tap(band, 'c')
  advance(band, 2.1)
  const recorded = band.song.tracks[0]!.layers.flatMap(
    (layer) => layer.events
  ).filter((event) => event.pad === 'closedHat')
  t.deepEqual(
    recorded.map((event) => event.tick),
    [24]
  )
})

test('MIDI export plays the swing too', (t) => {
  const song = { ...newSong(), swing: 75, loopTicks: BAR_TICKS }
  song.tracks[0]!.layers = [{ events: [hit(0), hit(24)] }]
  const midi = parseMidi(songToMidi(song))
  const drums = midi.tracks.find((track) => track.notes.length > 0)!
  t.deepEqual(
    drums.notes.map((note) => note.tick),
    [0, 36]
  )
})

test('the Song screen sets the swing, and says so', (t) => {
  const band = new Band(RATE)
  const item = SONG_ITEMS.find((each) => each.label === 'Swing')!
  t.is(item.value(band), 'straight')
  item.change!(band, 1, false)
  t.is(band.song.swing, 51)
  t.is(band.message, 'Swing 51%')
  item.change!(band, 1, true)
  t.is(item.value(band), '56%')
  item.change!(band, -1, true)
  item.change!(band, -1, true)
  t.is(band.song.swing, MIN_SWING)
  t.is(band.message, 'Swing off: straight sixteenths')
  for (let step = 0; step < 10; step++) {
    item.change!(band, 1, true)
  }

  t.is(band.song.swing, MAX_SWING)
})
