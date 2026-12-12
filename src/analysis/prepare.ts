import { resample } from '@gfargo/tsoundkit/wav'

/**
Analysis runs at this rate: plenty for pitch and drum hits, and four times
less work than 44.1 kHz.
*/
export const ANALYSIS_RATE = 22_050

export type Prepared = {
  data: Float32Array
  rate: number
  /**
  How much the audio was turned up to reach full scale.
  */
  gain: number
}

/**
Mono audio at the analysis rate, with any DC offset removed and the peak
turned up to 1.
*/
export const prepare = (data: Float32Array, rate: number): Prepared => {
  const audio = Float32Array.from(resample(data, rate, ANALYSIS_RATE))
  // A gentle high-pass (about 30 Hz) removes DC and rumble.
  const coefficient = Math.exp((-2 * Math.PI * 30) / ANALYSIS_RATE)
  let previousIn = 0
  let previousOut = 0
  let peak = 0
  for (let index = 0; index < audio.length; index++) {
    const input = audio[index]!
    const output = coefficient * (previousOut + input - previousIn)
    previousIn = input
    previousOut = output
    audio[index] = output
    peak = Math.max(peak, Math.abs(output))
  }

  const gain = peak > 1e-6 ? 1 / peak : 1
  for (let index = 0; index < audio.length; index++) {
    audio[index] = audio[index]! * gain
  }

  return { data: audio, rate: ANALYSIS_RATE, gain }
}
