import test from 'ava'
import { Engine } from '../engine/engine.js'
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

  t.true(first >= 1000 && first <= 1002, String(first))
})
