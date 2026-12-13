/**
A small Standard MIDI File reader for tests: enough to check what an export
holds, not just how long it is.
*/

export type ParsedNote = {
  tick: number
  note: number
  velocity: number
  duration: number
  channel: number
}

export type ParsedTrack = {
  name: string | undefined
  program: number | undefined
  /**
  Microseconds per beat, where the track sets the tempo.
  */
  tempo: number | undefined
  timeSignature: [number, number] | undefined
  notes: ParsedNote[]
  /**
  The tick the track's end-of-track event is on.
  */
  end: number
}

export type ParsedMidi = {
  format: number
  ticksPerBeat: number
  tracks: ParsedTrack[]
}

const text = (bytes: Uint8Array, at: number, length: number) =>
  new TextDecoder().decode(bytes.subarray(at, at + length))

const readMeta = (
  track: ParsedTrack,
  type: number,
  data: Uint8Array,
  tick: number
) => {
  switch (type) {
    case 0x03: {
      track.name = text(data, 0, data.length)
      break
    }

    case 0x51: {
      track.tempo = (data[0]! << 16) | (data[1]! << 8) | data[2]!
      break
    }

    case 0x58: {
      track.timeSignature = [data[0]!, 2 ** data[1]!]
      break
    }

    case 0x2f: {
      track.end = tick
      break
    }

    default: {
      break
    }
  }
}

const readTrack = (bytes: Uint8Array, start: number, end: number) => {
  const track: ParsedTrack = {
    name: undefined,
    program: undefined,
    tempo: undefined,
    timeSignature: undefined,
    notes: [],
    end: 0,
  }
  const open = new Map<string, ParsedNote>()
  let at = start
  let tick = 0
  let status = 0
  const variable = () => {
    let value = 0
    let byte: number
    do {
      byte = bytes[at++]!
      value = value * 128 + (byte & 0x7f)
    } while ((byte & 0x80) !== 0)

    return value
  }

  while (at < end) {
    tick += variable()
    if ((bytes[at]! & 0x80) !== 0) {
      status = bytes[at++]!
    }

    if (status === 0xff) {
      const type = bytes[at++]!
      const length = variable()
      readMeta(track, type, bytes.subarray(at, at + length), tick)
      at += length
      continue
    }

    const kind = status & 0xf0
    if (kind === 0xc0) {
      track.program = bytes[at++]!
      continue
    }

    const channel = status & 0x0f

    const note = bytes[at++]!
    const velocity = bytes[at++]!
    const id = `${channel}:${note}`
    if (kind === 0x90 && velocity > 0) {
      const started = { tick, note, velocity, duration: 0, channel }
      open.set(id, started)
      track.notes.push(started)
    } else if (kind === 0x80 || kind === 0x90) {
      const started = open.get(id)
      if (started) {
        started.duration = tick - started.tick
        open.delete(id)
      }
    }
  }

  return track
}

export const parseMidi = (bytes: Uint8Array): ParsedMidi => {
  if (text(bytes, 0, 4) !== 'MThd') {
    throw new Error('Not a MIDI file')
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const format = view.getUint16(8)
  const count = view.getUint16(10)
  const ticksPerBeat = view.getUint16(12)
  const tracks: ParsedTrack[] = []
  let at = 14
  for (let index = 0; index < count; index++) {
    if (text(bytes, at, 4) !== 'MTrk') {
      throw new Error(`Track ${index} has no MTrk header`)
    }

    const length = view.getUint32(at + 4)
    tracks.push(readTrack(bytes, at + 8, at + 8 + length))
    at += 8 + length
  }

  return { format, ticksPerBeat, tracks }
}
