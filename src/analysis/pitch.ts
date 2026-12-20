import { frequencyToMidi } from '../music/theory.js'

export type PitchFrame = {
  /**
  Seconds from the start, at the middle of the frame.
  */
  time: number
  /**
  Fractional MIDI note, or undefined where there's no clear pitch.
  */
  pitch: number | undefined
  /**
  How periodic the frame is, 0-1 (1 = a pure tone).
  */
  clarity: number
  /**
  RMS level, 0-1.
  */
  level: number
}

export type PitchOptions = {
  hop?: number
  window?: number
  minFrequency?: number
  maxFrequency?: number
  /**
  YIN's threshold: lower is stricter about calling a frame pitched.
  */
  threshold?: number
}

/**
Pitch of every frame with the YIN method (de Cheveigné and Kawahara, 2002):
the lag where the signal best matches a shifted copy of itself.
*/
/**
The first lag whose normalized difference falls under the threshold,
followed down to the bottom of its dip; -1 when none does.
*/
const firstDip = (
  difference: Float64Array,
  minLag: number,
  maxLag: number,
  threshold: number
): number => {
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (difference[lag]! < threshold) {
      let bottom = lag
      while (
        bottom + 1 <= maxLag &&
        difference[bottom + 1]! < difference[bottom]!
      ) {
        bottom++
      }

      return bottom
    }
  }

  return -1
}

/**
How loud `window` samples of `data` are from `start`: their root mean
square.
*/
const levelOf = (data: Float32Array, start: number, window: number): number => {
  let energy = 0
  for (let index = 0; index < window; index++) {
    const sample = data[start + index] ?? 0
    energy += sample * sample
  }

  return Math.sqrt(energy / window)
}

export const trackPitch = (
  data: Float32Array,
  rate: number,
  {
    hop = 256,
    window = 1024,
    minFrequency = 55,
    maxFrequency = 1100,
    threshold = 0.2,
  }: PitchOptions = {}
): PitchFrame[] => {
  const maxLag = Math.min(window - 1, Math.ceil(rate / minFrequency))
  const minLag = Math.max(2, Math.floor(rate / maxFrequency))
  const difference = new Float64Array(maxLag + 1)
  const frames: PitchFrame[] = []
  for (
    let start = 0;
    start + window <= Math.max(window, data.length);
    start += hop
  ) {
    const level = levelOf(data, start, window)
    const time = (start + window / 2) / rate
    if (level < 1e-3) {
      frames.push({ time, pitch: undefined, clarity: 0, level })
      continue
    }

    difference[0] = 0
    for (let lag = 1; lag <= maxLag; lag++) {
      let sum = 0
      for (let index = 0; index < window; index++) {
        const delta =
          (data[start + index] ?? 0) - (data[start + index + lag] ?? 0)
        sum += delta * delta
      }

      difference[lag] = sum
    }

    // Cumulative mean normalized difference.
    let running = 0
    for (let lag = 1; lag <= maxLag; lag++) {
      running += difference[lag]!
      difference[lag] = running > 0 ? (difference[lag]! * lag) / running : 1
    }

    const best = firstDip(difference, minLag, maxLag, threshold)

    if (best < 0) {
      frames.push({ time, pitch: undefined, clarity: 0, level })
    } else {
      // Parabolic interpolation around the dip for a finer lag.
      const before = difference[best - 1] ?? difference[best]!
      const after = difference[best + 1] ?? difference[best]!
      const middle = difference[best]!
      const bend = before + after - 2 * middle
      const shift = bend > 0 ? (before - after) / (2 * bend) : 0
      const lag = best + Math.max(-1, Math.min(1, shift))
      frames.push({
        time,
        pitch: frequencyToMidi(rate / lag),
        clarity: 1 - middle,
        level,
      })
    }
  }

  return frames
}
