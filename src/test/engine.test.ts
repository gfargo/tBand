import test from 'ava'
import { Engine } from '../engine/engine.js'
import { TrackChannel } from '../engine/track.js'
import { TRACK_KINDS } from '../engine/patch.js'
import { drumSounds } from '../sounds/drums.js'
import { LIBRARY } from '../sounds/library.js'
import { RATE } from './helpers.js'

const peak = (audio: Float32Array) => {
  let max = 0
  for (const value of audio) {
    max = Math.max(max, Math.abs(value))
  }

  return max
}

for (const kind of TRACK_KINDS) {
  test(`every ${kind} kit makes clean sound`, (t) => {
    t.is(LIBRARY[kind].length, 8)
    for (const sound of LIBRARY[kind]) {
      const sounds = TRACK_KINDS.map((each) =>
        each === kind ? sound : LIBRARY[each][0]!
      )
      const engine = new Engine(sounds, RATE, drumSounds, 100)
      const track = TRACK_KINDS.indexOf(kind)
      if (kind === 'drums') {
        engine.now({ type: 'hit', track, pad: 'kick', velocity: 1 })
        engine.schedule(RATE * 0.25, {
          type: 'hit',
          track,
          pad: 'snare',
          velocity: 1,
        })
      } else {
        for (const note of [48, 55, 60]) {
          engine.now({ type: 'noteOn', track, note, velocity: 1 })
        }

        engine.schedule(RATE * 0.4, { type: 'allOff', track })
      }

      const audio = engine.render(RATE)
      t.false(
        audio.some((value) => Number.isNaN(value)),
        sound.name
      )
      const level = peak(audio)
      t.true(level > 0.02, `${sound.name} is silent`)
      t.true(level <= 1, `${sound.name} clips`)
    }
  })
}

test('muting a track fades it out instead of clicking', (t) => {
  // The largest jump between neighbouring samples in the block after the
  // chords track is muted, or in the same block left playing.
  const largestStep = (mute: boolean) => {
    const engine = new Engine(
      TRACK_KINDS.map((kind) => LIBRARY[kind][0]!),
      RATE,
      drumSounds,
      100
    )
    for (const note of [60, 64]) {
      engine.now({ type: 'noteOn', track: 2, note, velocity: 0.8 })
    }

    for (let block = 0; block < 40; block++) {
      engine.render(256)
    }

    engine.tracks[2]!.muted = mute
    const audio = engine.render(256)
    let step = 0
    for (let index = 2; index < audio.length; index += 2) {
      step = Math.max(step, Math.abs(audio[index]! - audio[index - 2]!))
    }

    return step
  }

  const playing = largestStep(false)
  const muted = largestStep(true)
  t.true(muted < playing * 1.5, `${muted} against ${playing}`)
})

test('events land on the exact frame they were scheduled for', (t) => {
  const engine = new Engine(
    TRACK_KINDS.map((kind) => LIBRARY[kind][0]!),
    RATE,
    drumSounds,
    100
  )
  engine.schedule(1000, { type: 'hit', track: 0, pad: 'kick', velocity: 1 })
  const audio = engine.render(2048)
  let first = -1
  for (let index = 0; index < audio.length; index += 2) {
    if (Math.abs(audio[index]!) > 1e-6) {
      first = index / 2
      break
    }
  }

  // The limiter looks ahead, so everything leaves it a fixed delay later.
  const at = 1000 + engine.latency
  t.true(first >= at && first <= at + 2, String(first))
})

test('a drum hit dropped for room fades out instead of stopping dead', (t) => {
  const drums = LIBRARY.drums[0]!
  const render = (withCrash: boolean) => {
    const channel = new TrackChannel(drums, RATE, drumSounds)
    const out: [Float32Array, Float32Array] = [
      new Float32Array(8000),
      new Float32Array(8000),
    ]
    const send: [Float32Array, Float32Array] = [
      new Float32Array(8000),
      new Float32Array(8000),
    ]
    if (withCrash) {
      channel.hit('crash', 1)
    }

    channel.render(out, send, 0, 4000, 100, true)
    // Enough kicks at once to push the crash out.
    for (let hit = 0; hit < 24; hit++) {
      channel.hit('kick', 0.5)
    }

    channel.render(out, send, 4000, 4000, 100, true)
    return out[0]
  }

  const both = render(true)
  const kicks = render(false)
  const crash = (frame: number) => both[frame]! - kicks[frame]!
  const loudness = (from: number, to: number) => {
    let sum = 0
    for (let frame = from; frame < to; frame++) {
      sum += crash(frame) ** 2
    }

    return Math.sqrt(sum / (to - from))
  }

  const before = loudness(3800, 4000)
  t.true(before > 0.01, String(before))
  t.true(loudness(4000, 4088) > before * 0.5, 'still sounding as it fades')
  t.true(loudness(4800, 8000) < 1e-6, 'gone once the fade is over')
})

test('a whole band played hard stays under full scale', (t) => {
  const engine = new Engine(
    TRACK_KINDS.map((kind) => LIBRARY[kind][0]!),
    RATE,
    drumSounds,
    100
  )
  for (const [track, kind] of TRACK_KINDS.entries()) {
    if (kind === 'drums') {
      for (const pad of ['kick', 'snare', 'crash'] as const) {
        engine.now({ type: 'hit', track, pad, velocity: 1 })
      }
    } else {
      for (const note of [36, 43, 48, 52, 55, 60, 64, 67, 72]) {
        engine.now({ type: 'noteOn', track, note, velocity: 1 })
      }
    }
  }

  const audio = engine.render(RATE)
  const loudest = peak(audio)
  t.true(loudest <= 0.9, String(loudest))
  t.true(loudest > 0.5, String(loudest))
})
