import test from 'ava'
import { Engine } from '../engine/engine.js'
import { TRACK_KINDS } from '../engine/patch.js'
import { TrackChannel } from '../engine/track.js'
import { drumSounds } from '../sounds/drums.js'
import { LIBRARY } from '../sounds/library.js'
import { RATE } from './helpers.js'

/**
Every kit at `variant`, with the whole band playing at 0 and again at
`again` seconds.
*/
const band = (variant: number, again: number): Engine => {
  const engine = new Engine(
    TRACK_KINDS.map((kind) => LIBRARY[kind][variant]!),
    RATE,
    drumSounds,
    100
  )
  for (const start of [0, Math.round(again * RATE)]) {
    engine.schedule(start, { type: 'hit', track: 0, pad: 'kick', velocity: 1 })
    engine.schedule(start + 2000, {
      type: 'hit',
      track: 0,
      pad: 'snare',
      velocity: 1,
    })
    for (const track of [1, 2, 3]) {
      for (const note of [48, 55, 60]) {
        engine.schedule(start, { type: 'noteOn', track, note, velocity: 0.9 })
      }

      engine.schedule(start + RATE / 2, { type: 'allOff', track })
    }
  }

  return engine
}

test('a band with nothing playing rests and stays silent', (t) => {
  const engine = band(0, 1000)
  for (let frame = 0; frame < RATE * 14; frame += 220) {
    engine.render(220)
  }

  t.true(engine.tracks.every((track) => track.resting))
  t.true(engine.render(RATE).every((value) => value === 0))
})

for (let variant = 0; variant < 8; variant++) {
  test(`resting sounds the same as mixing every frame (kits ${variant + 1})`, (t) => {
    const resting = band(variant, 16)
    const full = band(variant, 16)
    full.rests = false
    let rested = false
    let difference = 0
    for (let frame = 0; frame < RATE * 19; frame += 220) {
      const a = resting.render(220)
      const b = full.render(220)
      for (const [index, value] of a.entries()) {
        difference = Math.max(difference, Math.abs(value - b[index]!))
      }

      rested ||= resting.tracks.every((track) => track.resting)
      t.false(full.tracks.some((track) => track.resting))
    }

    t.true(rested, 'the tracks never rested')
    // Float rounding, far under anything a player can sound.
    t.true(difference < 1e-6, `differs by ${difference}`)
  })
}

test('a resting track wakes on the next note', (t) => {
  const engine = band(0, 1000)
  for (let frame = 0; frame < RATE * 14; frame += 220) {
    engine.render(220)
  }

  t.true(engine.tracks[2]!.resting)
  engine.now({ type: 'noteOn', track: 2, note: 60, velocity: 1 })
  const audio = engine.render(2205)
  t.false(engine.tracks[2]!.resting)
  t.true(audio.some((value) => Math.abs(value) > 0.01))
})

/**
A drum track whose tone filter runs during a kick, then is bypassed by
turning the tone up, then plays silence for `seconds`.
*/
const bypassedMidKick = (seconds: number, rests: boolean) => {
  const channel = new TrackChannel(LIBRARY.drums[0]!, RATE, drumSounds)
  channel.rests = rests
  const out: [Float32Array, Float32Array] = [
    new Float32Array(512),
    new Float32Array(512),
  ]
  const send: [Float32Array, Float32Array] = [
    new Float32Array(512),
    new Float32Array(512),
  ]
  const block = () => {
    for (const buffer of [...out, ...send]) {
      buffer.fill(0)
    }

    channel.render({ out, send }, { offset: 0, count: 512 }, 100, true)
    return out[0]
  }

  channel.tone = 0.2
  channel.hit('kick', 1)
  for (let index = 0; index < 6; index++) {
    block()
  }

  // A tone this bright opens the filter past hearing, so it is skipped.
  channel.tone = 0.5
  for (let frame = 0; frame < RATE * seconds; frame += 512) {
    block()
  }

  return { channel, block }
}

test('a track rests after its filter is switched off mid-sound', (t) => {
  const { channel } = bypassedMidKick(10, true)
  t.true(channel.resting)
})

test('turning a filter back on out of silence makes no sound', (t) => {
  const { channel, block } = bypassedMidKick(3, false)
  channel.tone = 0.2
  t.true(block().every((value) => value === 0))
})
