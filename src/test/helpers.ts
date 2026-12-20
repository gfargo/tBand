import { FakeTime } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { type Song } from '../song/song.js'

export const RATE = 44_100

/**
A band whose messages time themselves by a clock the test moves (`time`,
in seconds), so how long a message has been up never depends on how busy
the machine is. The band's message board reads the clock `Date.now` is at
the moment it is made, so only that moment is faked.
*/
export const bandOnFakeTime = (
  song?: Song,
  options?: ConstructorParameters<typeof Band>[2]
): { band: Band; time: FakeTime } => {
  const time = new FakeTime()
  const real = Date.now
  Date.now = () => Math.round(time.time * 1000)
  try {
    return { band: new Band(RATE, song, options), time }
  } finally {
    Date.now = real
  }
}

/**
Run the engine forward, in small blocks as the sound card would ask.
*/
export const advance = (band: Band, seconds: number): void => {
  const frames = Math.round(seconds * RATE)
  for (let done = 0; done < frames; done += 441) {
    band.engine.render(Math.min(441, frames - done))
  }
}

/**
Tap a key: press it, hold it a moment, let go.
*/
export const tap = (band: Band, key: string, hold = 0.05): void => {
  band.keyDown(key)
  advance(band, hold)
  band.keyUp(key)
}

/**
A harmonic tone that sounds a little like a voice: a few overtones, slight
vibrato and breath.
*/
export const hum = (
  notes: number[],
  seconds: number,
  rate = RATE,
  gap = 0.2
): Float32Array => {
  const out = new Float32Array(
    Math.round((notes.length * seconds + 0.3) * rate)
  )
  for (const [index, note] of notes.entries()) {
    const start = 0.05 + index * seconds
    const length = seconds * (1 - gap)
    const frequency = 440 * 2 ** ((note - 69) / 12)
    const first = Math.round(start * rate)
    let phase = 0
    for (let sample = 0; sample < length * rate; sample++) {
      const time = sample / rate
      phase +=
        (2 *
          Math.PI *
          frequency *
          (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * time))) /
        rate
      const envelope =
        Math.min(1, time / 0.03) * Math.min(1, (length - time) / 0.05)
      const value =
        0.5 * Math.sin(phase) +
        0.25 * Math.sin(2 * phase) +
        0.12 * Math.sin(3 * phase)
      out[first + sample]! += value * envelope * 0.6
    }
  }

  return out
}
