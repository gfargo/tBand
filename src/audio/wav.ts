export type DecodedWav = {
  sampleRate: number
  channels: number
  /**
  The audio mixed down to one channel, from -1 to 1.
  */
  data: Float32Array
}

const PCM = 1
const FLOAT = 3
const EXTENSIBLE = 0xff_fe

/**
Encode audio as a 16-bit PCM WAV file. `samples` is interleaved when there is
more than one channel.
*/
export const encodeWav = (
  samples: Float32Array,
  sampleRate: number,
  channels = 1
): Uint8Array => {
  const dataSize = samples.length * 2
  const bytes = new Uint8Array(44 + dataSize)
  const view = new DataView(bytes.buffer)
  const ascii = (text: string, at: number) => {
    for (const [index, character] of [...text].entries()) {
      view.setUint8(at + index, character.codePointAt(0)!)
    }
  }

  ascii('RIFF', 0)
  view.setUint32(4, 36 + dataSize, true)
  ascii('WAVE', 8)
  ascii('fmt ', 12)
  view.setUint32(16, 16, true)
  view.setUint16(20, PCM, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  ascii('data', 36)
  view.setUint32(40, dataSize, true)
  for (const [index, value] of samples.entries()) {
    view.setInt16(44 + index * 2, toInt16(value), true)
  }

  return bytes
}

export const toInt16 = (value: number): number =>
  Math.round(Math.max(-1, Math.min(1, value)) * 32_767)

/**
Decode a PCM (8, 16, 24 or 32-bit) or 32/64-bit float WAV file, mixed down to
mono. Throws on anything else.
*/
export const decodeWav = (bytes: Uint8Array): DecodedWav => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (at: number) =>
    String.fromCodePoint(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') {
    throw new Error('not a WAV file')
  }

  let format: number | undefined
  let channels = 1
  let sampleRate = 44_100
  let bits = 16
  let data: { start: number; end: number } | undefined

  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = ascii(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      format = view.getUint16(body, true)
      channels = view.getUint16(body + 2, true)
      sampleRate = view.getUint32(body + 4, true)
      bits = view.getUint16(body + 14, true)
      if (format === EXTENSIBLE && size >= 26) {
        // The real format is the first two bytes of the sub-format GUID.
        format = view.getUint16(body + 24, true)
      }
    } else if (id === 'data') {
      data = { start: body, end: Math.min(bytes.length, body + size) }
    }

    // Chunks are padded to an even length.
    offset = body + size + (size % 2)
  }

  if (format === undefined || data === undefined) {
    throw new Error('WAV file has no fmt or data chunk')
  }

  if (channels < 1) {
    throw new Error('WAV file has no channels')
  }

  const read = sampleReader(format, bits)
  const size = bits / 8
  const frames = Math.floor((data.end - data.start) / (size * channels))
  const mono = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0
    for (let channel = 0; channel < channels; channel++) {
      sum += read(view, data.start + (frame * channels + channel) * size)
    }

    mono[frame] = sum / channels
  }

  return { sampleRate, channels, data: mono }
}

const int24 = (view: DataView, offset: number) => {
  const value =
    view.getUint8(offset) |
    (view.getUint8(offset + 1) << 8) |
    (view.getInt8(offset + 2) << 16)
  return value
}

const sampleReader = (
  format: number,
  bits: number
): ((view: DataView, offset: number) => number) => {
  if (format === FLOAT && bits === 32) {
    return (view, offset) => view.getFloat32(offset, true)
  }

  if (format === FLOAT && bits === 64) {
    return (view, offset) => view.getFloat64(offset, true)
  }

  if (format !== PCM) {
    throw new Error(`unsupported WAV encoding (format ${format})`)
  }

  switch (bits) {
    case 8: {
      return (view, offset) => (view.getUint8(offset) - 128) / 128
    }

    case 16: {
      return (view, offset) => view.getInt16(offset, true) / 32_768
    }

    case 24: {
      return (view, offset) => int24(view, offset) / 8_388_608
    }

    case 32: {
      return (view, offset) => view.getInt32(offset, true) / 2_147_483_648
    }

    default: {
      throw new Error(`unsupported WAV bit depth (${bits})`)
    }
  }
}

/**
Change the sample rate of mono audio with linear interpolation. Also used to
pitch a sound: resampling by 2 plays it an octave higher.
*/
export const resample = (
  data: Float32Array,
  from: number,
  to: number
): Float32Array => {
  if (from === to || data.length === 0) {
    return data
  }

  const ratio = from / to
  const length = Math.max(1, Math.floor(data.length / ratio))
  const output = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const position = index * ratio
    const left = Math.floor(position)
    const fraction = position - left
    const a = data[left] ?? 0
    const b = data[left + 1] ?? a
    output[index] = a + (b - a) * fraction
  }

  return output
}
