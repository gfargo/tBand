/**
Small sound-shaping helpers shared by the synthesized instruments.
*/

export type FilterType = 'lowpass' | 'highpass' | 'bandpass'

/**
Run a 12 dB/octave biquad filter over `data` in place (RBJ cookbook).
*/
export type FilterOptions = {
  type: FilterType
  frequency: number
  q: number
  sampleRate: number
}

export const filter = (
  data: Float32Array,
  { type, frequency, q, sampleRate }: FilterOptions
): Float32Array => {
  const w0 = (2 * Math.PI * Math.min(frequency, sampleRate * 0.49)) / sampleRate
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  let b0: number
  let b1: number
  let b2: number
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = b0
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = b0
  } else {
    b0 = alpha
    b1 = 0
    b2 = -alpha
  }

  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (const [index, x] of data.entries()) {
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    data[index] = y
  }

  return data
}

/**
A deterministic noise source, so every run makes the same sounds.
*/
export const noise = (seed: number): (() => number) => {
  let state = seed >>> 0
  if (state === 0) {
    state = 1
  }

  return () => {
    // Xorshift32.
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    return (state / 0xff_ff_ff_ff) * 2 - 1
  }
}

/**
Scale `data` so its loudest sample is `peak`.
*/
export const normalize = (data: Float32Array, peak = 0.9): Float32Array => {
  let max = 0
  for (const value of data) {
    max = Math.max(max, Math.abs(value))
  }

  if (max > 0) {
    const gain = peak / max
    for (const [index, value] of data.entries()) {
      data[index] = value * gain
    }
  }

  return data
}

/**
Soft saturation; `amount` 1 is gentle, 4 is heavy.
*/
export const drive = (data: Float32Array, amount: number): Float32Array => {
  if (amount <= 1) {
    return data
  }

  const scale = Math.tanh(amount)
  for (const [index, value] of data.entries()) {
    data[index] = Math.tanh(value * amount) / scale
  }

  return data
}

/**
Lower the bit depth and sample rate, for a gritty, old-sampler sound.
*/
export const crush = (
  data: Float32Array,
  bits: number,
  hold: number
): Float32Array => {
  const steps = 2 ** (bits - 1)
  let held = 0
  for (const [index, value] of data.entries()) {
    if (index % hold === 0) {
      held = Math.round(value * steps) / steps
    }

    data[index] = held
  }

  return data
}

/**
Fade the first and last few milliseconds so a sound never starts or stops
on a click.
*/
export const fadeEdges = (
  data: Float32Array,
  sampleRate: number,
  attack = 0.0015,
  release = 0.01
): Float32Array => {
  const attackFrames = Math.min(data.length, Math.round(attack * sampleRate))
  const releaseFrames = Math.min(data.length, Math.round(release * sampleRate))
  for (let index = 0; index < attackFrames; index++) {
    data[index]! *= index / attackFrames
  }

  for (let index = 0; index < releaseFrames; index++) {
    data[data.length - 1 - index]! *= index / releaseFrames
  }

  return data
}

/**
Drop the silent tail of a sound.
*/
export const trimSilence = (
  data: Float32Array,
  threshold = 0.0005
): Float32Array => {
  let end = data.length
  while (end > 1 && Math.abs(data[end - 1]!) < threshold) {
    end--
  }

  return data.subarray(0, end)
}
