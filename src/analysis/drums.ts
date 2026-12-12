import type { PadId } from '../drums/pads.js'
import { magnitudes } from './fft.js'

export type DrumHit = {
  /**
  Seconds from the start of the recording.
  */
  time: number
  /**
  Sample index of the hit in the analysed audio.
  */
  index: number
  /**
  0-1, from how loud the hit was compared with the loudest.
  */
  velocity: number
  pad: PadId
  /**
  The features the pad was picked from, kept for tests and tuning.
  */
  centroid: number
  low: number
  high: number
  decay: number
}

const FRAME = 1024
const HOP = 256

/**
Where hits start: peaks in spectral flux (how much new energy arrives in
each frame), above a moving threshold.
*/
export const findOnsets = (data: Float32Array, rate: number): number[] => {
  const frames = Math.max(0, Math.floor((data.length - FRAME) / HOP) + 1)
  const flux = new Float64Array(frames)
  // Start from silence, so a hit right at the start still counts.
  let previous: Float64Array = new Float64Array(FRAME / 2)
  for (let frame = 0; frame < frames; frame++) {
    const spectrum = magnitudes(data, frame * HOP, FRAME)
    for (let bin = 0; bin < spectrum.length; bin++) {
      spectrum[bin] = Math.log1p(100 * spectrum[bin]!)
    }

    let sum = 0
    for (const [bin, element] of spectrum.entries()) {
      sum += Math.max(0, element - previous[bin]!)
    }

    flux[frame] = sum

    previous = spectrum
  }

  const peak = Math.max(1e-9, ...flux)
  const onsets: number[] = []
  const minGap = Math.round((0.07 * rate) / HOP)
  let last = -minGap
  for (let frame = 0; frame < frames; frame++) {
    const value = flux[frame]!
    if (
      value < peak * 0.12 ||
      value < (flux[frame - 1] ?? 0) ||
      value < (flux[frame + 1] ?? 0)
    ) {
      continue
    }

    let around = 0
    let count = 0
    for (let offset = -8; offset <= 8; offset++) {
      const other = flux[frame + offset]
      if (other === undefined) {
        continue
      }

      around += other
      count++
    }

    if (value < (around / count) * 1.4 + peak * 0.04 || frame - last < minGap) {
      continue
    }

    onsets.push(frame * HOP + FRAME / 2 - HOP)
    last = frame
  }

  return onsets.map((sample) => Math.max(0, sample))
}

/**
The loudest point within `span` samples after `index`.
*/
const peakAfter = (data: Float32Array, index: number, span: number) => {
  let peak = 0
  let at = index
  for (
    let offset = 0;
    offset < span && index + offset < data.length;
    offset++
  ) {
    const value = Math.abs(data[index + offset]!)
    if (!(value > peak)) {
      continue
    }

    peak = value
    at = index + offset
  }

  return { peak, at }
}

/**
Seconds from the hit's peak until it falls to a quarter, up to `limit`
samples (or the next hit).
*/
const decayTime = (
  data: Float32Array,
  from: number,
  limit: number,
  rate: number
) => {
  const block = Math.round(rate * 0.005)
  let peak = 0
  let lastLoud = from
  for (
    let start = from;
    start < from + limit && start < data.length;
    start += block
  ) {
    let sum = 0
    for (
      let index = start;
      index < start + block && index < data.length;
      index++
    ) {
      sum += data[index]! * data[index]!
    }

    const level = Math.sqrt(sum / block)
    peak = Math.max(peak, level)
    if (level > peak * 0.25) {
      lastLoud = start
    }
  }

  return (lastLoud - from) / rate
}

/**
Sort a hit by its sound: lots of low end is a kick, mostly hiss is a hat
(open if it rings), anything in between a snare. A hat played over a kick
that is still ringing shares the window with that low end, so the hiss is
measured against what is above the kick's range.
*/
export const classifyHit = (
  centroid: number,
  low: number,
  high: number,
  decay: number
): PadId => {
  if ((low > 0.3 && centroid < 1500) || centroid < 400) {
    return 'kick'
  }

  const above = Math.max(1 - low, 1e-9)
  const bright = high / above
  // The kick's low end drags the centroid down, so judge the hiss by where
  // the rest of the sound sits.
  const upper = centroid / above
  if (bright > 0.72 && upper > 5500) {
    return decay > 0.2 ? 'openHat' : 'closedHat'
  }

  return 'snare'
}

/**
Find the hits in a recording (a beatbox, a tapped desk, a drum loop) and
say which drum each one sounds like.
*/
export const detectHits = (data: Float32Array, rate: number): DrumHit[] => {
  const onsets = findOnsets(data, rate)
  const loudest = Math.max(
    1e-6,
    ...onsets.map(
      (onset) => peakAfter(data, onset, Math.round(rate * 0.03)).peak
    )
  )
  const size = 2048
  const binHz = rate / size
  return onsets.map((onset, number) => {
    const next = onsets[number + 1] ?? data.length
    const { peak } = peakAfter(data, onset, Math.round(rate * 0.03))
    const spectrum = magnitudes(data, onset, size)
    let total = 0
    let weighted = 0
    let low = 0
    let high = 0
    for (let bin = 1; bin < spectrum.length; bin++) {
      const power = spectrum[bin]! ** 2
      const frequency = bin * binHz
      total += power
      weighted += power * frequency
      if (frequency < 180) {
        low += power
      } else if (frequency > 4000) {
        high += power
      }
    }

    total = Math.max(total, 1e-12)
    const decay = decayTime(
      data,
      onset,
      Math.min(next - onset, Math.round(rate * 0.6)),
      rate
    )
    const centroid = weighted / total
    return {
      time: onset / rate,
      index: onset,
      velocity: Math.min(1, 0.3 + 0.7 * Math.sqrt(peak / loudest)),
      pad: classifyHit(centroid, low / total, high / total, decay),
      centroid,
      low: low / total,
      high: high / total,
      decay,
    }
  })
}
