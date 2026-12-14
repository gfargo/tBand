/**
Reads Standard MIDI Files: the notes, the tempo and time signature, track
names, and where the file ends. Enough to bring a loop from tPiano, tDrums,
tBass or a DAW onto a track. tSoundKit only writes MIDI, so tBand reads it here.
*/

/**
One note from the file, its times in the file's own ticks.
*/
export type MidiFileNote = {
  tick: number
  note: number
  /**
  1 to 127.
  */
  velocity: number
  /**
  How long it's held, in ticks: at least 1.
  */
  duration: number
  /**
  0 to 15 (9 is General MIDI drums, channel 10 to a player).
  */
  channel: number
  /**
  The track chunk it came from, counted from 0.
  */
  track: number
}

export type MidiFile = {
  format: number
  ticksPerBeat: number
  /**
  The first tempo the file sets, in beats per minute.
  */
  tempo: number | undefined
  /**
  Beats per bar and the beat's note value, where the file says.
  */
  timeSignature: [number, number] | undefined
  /**
  Each track chunk's name, where it has one.
  */
  trackNames: Array<string | undefined>
  notes: MidiFileNote[]
  /**
  The tick the file ends on: its last end-of-track event or note end.
  */
  end: number
}

class Reader {
  at = 0
  constructor(
    readonly bytes: Uint8Array,
    readonly limit = bytes.length
  ) {}

  get done(): boolean {
    return this.at >= this.limit
  }

  byte(): number {
    if (this.at >= this.limit) {
      throw new Error('The file ends in the middle of a track')
    }

    return this.bytes[this.at++]!
  }

  take(length: number): Uint8Array {
    if (this.at + length > this.limit) {
      throw new Error('The file ends in the middle of a track')
    }

    const slice = this.bytes.subarray(this.at, this.at + length)
    this.at += length
    return slice
  }

  /**
  A variable-length quantity: seven bits a byte, high bit set on all but
  the last, at most four bytes.
  */
  variable(): number {
    let value = 0
    for (let count = 0; count < 4; count++) {
      const byte = this.byte()
      value = value * 128 + (byte & 0x7f)
      if ((byte & 0x80) === 0) {
        return value
      }
    }

    throw new Error('A length in the file is too long')
  }
}

const ascii = (bytes: Uint8Array): string => String.fromCodePoint(...bytes)

const readUint32 = (bytes: Uint8Array, at: number): number =>
  bytes[at]! * 0x1_00_00_00 +
  (bytes[at + 1]! << 16) +
  (bytes[at + 2]! << 8) +
  bytes[at + 3]!

const readUint16 = (bytes: Uint8Array, at: number): number =>
  (bytes[at]! << 8) + bytes[at + 1]!

type TrackResult = {
  name: string | undefined
  notes: MidiFileNote[]
  end: number
  tempo: number | undefined
  timeSignature: [number, number] | undefined
}

/**
The meta events tBand uses: the track's name, the tempo and the time
signature, each the first the track sets.
*/
const readMeta = (result: TrackResult, type: number, data: Uint8Array) => {
  if (type === 0x03 && result.name === undefined) {
    const name = new TextDecoder().decode(data).trim()
    result.name = name === '' ? undefined : name
  } else if (type === 0x51 && data.length >= 3 && result.tempo === undefined) {
    const micros = (data[0]! << 16) + (data[1]! << 8) + data[2]!
    // Microseconds a beat don't divide evenly: 110 BPM is 545,454.
    if (micros > 0) {
      result.tempo = Math.round(6_000_000_000 / micros) / 100
    }
  } else if (
    type === 0x58 &&
    data.length >= 2 &&
    result.timeSignature === undefined
  ) {
    result.timeSignature = [data[0]!, 2 ** data[1]!]
  }
}

/**
One track chunk's events. Notes still held at its end stop there.
*/
const readTrack = (
  bytes: Uint8Array,
  start: number,
  length: number,
  track: number
): TrackResult => {
  const reader = new Reader(bytes, start + length)
  reader.at = start
  const result: TrackResult = {
    name: undefined,
    notes: [],
    end: 0,
    tempo: undefined,
    timeSignature: undefined,
  }
  // Notes held on each channel and key, oldest first.
  type Held = { tick: number; velocity: number }
  const held = new Map<number, Held[]>()
  let tick = 0
  let status = 0
  const noteOff = (channel: number, note: number) => {
    const key = channel * 128 + note
    const started = held.get(key)?.shift()
    if (started !== undefined) {
      result.notes.push({
        tick: started.tick,
        note,
        velocity: started.velocity,
        duration: Math.max(1, tick - started.tick),
        channel,
        track,
      })
    }
  }

  while (!reader.done) {
    tick += reader.variable()
    let byte = reader.byte()
    if (byte === 0xff) {
      const type = reader.byte()
      if (type === 0x2f) {
        break
      }

      readMeta(result, type, reader.take(reader.variable()))
      continue
    }

    if (byte === 0xf0 || byte === 0xf7) {
      reader.take(reader.variable())
      continue
    }

    if (byte < 0x80) {
      // Running status: the byte is the first data byte.
      if (status === 0) {
        throw new Error("The file's events don't make sense")
      }

      reader.at--
      byte = status
    } else {
      status = byte
    }

    const kind = byte & 0xf0
    const channel = byte & 0x0f
    const first = reader.byte() & 0x7f
    // Program change and channel pressure carry one data byte.
    const second = kind === 0xc0 || kind === 0xd0 ? 0 : reader.byte() & 0x7f
    if (kind === 0x90 && second > 0) {
      const key = channel * 128 + first
      const list = held.get(key) ?? []
      list.push({ tick, velocity: second })
      held.set(key, list)
    } else if (kind === 0x80 || kind === 0x90) {
      noteOff(channel, first)
    }
  }

  result.end = tick
  // Notes never let go of end with the track.
  for (const [key, list] of held) {
    for (const started of list) {
      result.notes.push({
        tick: started.tick,
        note: key % 128,
        velocity: started.velocity,
        duration: Math.max(1, tick - started.tick),
        channel: Math.floor(key / 128),
        track,
      })
    }
  }

  return result
}

/**
Read a Standard MIDI File. Throws an error that says, in plain words, why a
file can't be read.
*/
export const readMidi = (bytes: Uint8Array): MidiFile => {
  if (bytes.length < 14 || ascii(bytes.subarray(0, 4)) !== 'MThd') {
    throw new Error("This isn't a MIDI file")
  }

  const format = readUint16(bytes, 8)
  if (format > 2) {
    throw new Error(`MIDI format ${format} isn't one tBand knows`)
  }

  const division = readUint16(bytes, 12)
  if ((division & 0x80_00) !== 0) {
    throw new Error('The file counts time in SMPTE frames, not beats')
  }

  if (division === 0) {
    throw new Error('The file has no beat length')
  }

  const file: MidiFile = {
    format,
    ticksPerBeat: division,
    tempo: undefined,
    timeSignature: undefined,
    trackNames: [],
    notes: [],
    end: 0,
  }
  let at = 8 + readUint32(bytes, 4)
  let track = 0
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes.subarray(at, at + 4))
    const length = readUint32(bytes, at + 4)
    const start = at + 8
    at = start + length
    // Chunks of other types are for other programs.
    if (type !== 'MTrk') {
      continue
    }

    const result = readTrack(
      bytes,
      start,
      Math.min(length, bytes.length - start),
      track
    )
    file.trackNames.push(result.name)
    file.notes.push(...result.notes)
    file.tempo ??= result.tempo
    file.timeSignature ??= result.timeSignature
    file.end = Math.max(file.end, result.end)
    for (const note of result.notes) {
      file.end = Math.max(file.end, note.tick + note.duration)
    }

    track++
  }

  if (track === 0) {
    throw new Error('The file has no tracks')
  }

  file.notes.sort((a, b) =>
    a.tick === b.tick ? a.note - b.note : a.tick - b.tick
  )
  return file
}
