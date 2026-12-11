/**
In-place radix-2 FFT. `real` and `imaginary` must have the same power-of-two
length.
*/
export const fft = (real: Float64Array, imaginary: Float64Array): void => {
  const size = real.length
  for (let index = 1, reversed = 0; index < size; index++) {
    let bit = size >> 1
    for (; (reversed & bit) !== 0; bit >>= 1) {
      reversed ^= bit
    }

    reversed ^= bit
    if (index >= reversed) {
      continue
    }

    const realValue = real[index]!
    real[index] = real[reversed]!
    real[reversed] = realValue
    const imaginaryValue = imaginary[index]!
    imaginary[index] = imaginary[reversed]!
    imaginary[reversed] = imaginaryValue
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length
    const stepReal = Math.cos(angle)
    const stepImaginary = Math.sin(angle)
    for (let start = 0; start < size; start += length) {
      let wReal = 1
      let wImaginary = 0
      for (let offset = 0; offset < length / 2; offset++) {
        const a = start + offset
        const b = a + length / 2
        const bReal = real[b]! * wReal - imaginary[b]! * wImaginary
        const bImaginary = real[b]! * wImaginary + imaginary[b]! * wReal
        real[b] = real[a]! - bReal
        imaginary[b] = imaginary[a]! - bImaginary
        real[a] = real[a]! + bReal
        imaginary[a] = imaginary[a]! + bImaginary
        const nextReal = wReal * stepReal - wImaginary * stepImaginary
        wImaginary = wReal * stepImaginary + wImaginary * stepReal
        wReal = nextReal
      }
    }
  }
}

const windows = new Map<number, Float64Array>()

/**
A Hann window of `size` points, cached.
*/
export const hann = (size: number): Float64Array => {
  let window = windows.get(size)
  if (!window) {
    window = new Float64Array(size)
    for (let index = 0; index < size; index++) {
      window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1))
    }

    windows.set(size, window)
  }

  return window
}

/**
Magnitude spectrum (size / 2 bins) of `size` samples from `start`, windowed.
Samples past the end count as silence.
*/
export const magnitudes = (
  data: Float32Array,
  start: number,
  size: number
): Float64Array => {
  const window = hann(size)
  const real = new Float64Array(size)
  const imaginary = new Float64Array(size)
  for (let index = 0; index < size; index++) {
    const at = start + index
    real[index] = at >= 0 && at < data.length ? data[at]! * window[index]! : 0
  }

  fft(real, imaginary)
  const result = new Float64Array(size / 2)
  for (let bin = 0; bin < size / 2; bin++) {
    result[bin] = Math.hypot(real[bin]!, imaginary[bin]!)
  }

  return result
}
