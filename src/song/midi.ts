import { Buffer } from 'node:buffer'

export type MidiNote = {
  /**
  Start, in ticks.
  */
  tick: number
  note: number
  velocity: number
  /**
  Length, in ticks.
  */
  duration: number
}

export const TICKS_PER_BEAT = 96

const variableLength = (value: number): number[] => {
  const bytes = [value & 0x7f]
  let rest = value >> 7
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80)
    rest >>= 7
  }

  return bytes
}

/**
Write a type-0 Standard MIDI File with one track of notes on `channel`
(0-based; 9 is the General MIDI drum channel).
*/
export const encodeMidi = (
  notes: readonly MidiNote[],
  tempo: number,
  channel = 9,
  name = 'tBand'
): Uint8Array => {
  type Event = { tick: number; bytes: number[]; order: number }
  const events: Event[] = []
  const microseconds = Math.round(60_000_000 / tempo)
  const title = [...Buffer.from(name, 'utf8')]
  events.push(
    {
      tick: 0,
      order: 0,
      bytes: [0xff, 0x03, ...variableLength(title.length), ...title],
    },
    {
      tick: 0,
      order: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (microseconds >> 16) & 0xff,
        (microseconds >> 8) & 0xff,
        microseconds & 0xff,
      ],
    },
    { tick: 0, order: 0, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] }
  )
  for (const note of notes) {
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity)))
    events.push(
      {
        tick: note.tick,
        order: 2,
        bytes: [0x90 | channel, note.note, velocity],
      },
      {
        tick: note.tick + note.duration,
        order: 1,
        bytes: [0x80 | channel, note.note, 0],
      }
    )
  }

  // Note-offs before note-ons at the same tick, so repeated notes retrigger.
  events.sort((a, b) =>
    a.tick === b.tick ? a.order - b.order : a.tick - b.tick
  )
  const end = events.at(-1)?.tick ?? 0
  events.push({ tick: end, order: 3, bytes: [0xff, 0x2f, 0x00] })

  const data: number[] = []
  let last = 0
  for (const event of events) {
    data.push(...variableLength(event.tick - last), ...event.bytes)
    last = event.tick
  }

  const header = Buffer.alloc(14)
  header.write('MThd', 0)
  header.writeUInt32BE(6, 4)
  header.writeUInt16BE(0, 8)
  header.writeUInt16BE(1, 10)
  header.writeUInt16BE(TICKS_PER_BEAT, 12)
  const trackHeader = Buffer.alloc(8)
  trackHeader.write('MTrk', 0)
  trackHeader.writeUInt32BE(data.length, 4)
  return Buffer.concat([header, trackHeader, Buffer.from(data)])
}

export type MidiTrack = {
  name: string
  channel: number
  notes: readonly MidiNote[]
  /**
  General MIDI program (0-127), sent at the start; omit for drums.
  */
  program?: number
}

const trackChunk = (
  events: Array<{ tick: number; order: number; bytes: number[] }>
) => {
  events.sort((a, b) =>
    a.tick === b.tick ? a.order - b.order : a.tick - b.tick
  )
  const end = events.at(-1)?.tick ?? 0
  events.push({ tick: end, order: 3, bytes: [0xff, 0x2f, 0x00] })
  const data: number[] = []
  let last = 0
  for (const event of events) {
    data.push(...variableLength(event.tick - last), ...event.bytes)
    last = event.tick
  }

  const header = Buffer.alloc(8)
  header.write('MTrk', 0)
  header.writeUInt32BE(data.length, 4)
  return Buffer.concat([header, Buffer.from(data)])
}

const nameEvent = (name: string) => {
  const title = [...Buffer.from(name, 'utf8')]
  return {
    tick: 0,
    order: 0,
    bytes: [0xff, 0x03, ...variableLength(title.length), ...title],
  }
}

/**
Write a type-1 Standard MIDI File: a tempo track, then one track per
instrument, so a DAW opens each part on its own track.
*/
export const encodeMidiFile = (
  tracks: readonly MidiTrack[],
  tempo: number,
  name = 'tBand'
): Uint8Array => {
  const microseconds = Math.round(60_000_000 / tempo)
  const chunks = [
    trackChunk([
      nameEvent(name),
      {
        tick: 0,
        order: 0,
        bytes: [
          0xff,
          0x51,
          0x03,
          (microseconds >> 16) & 0xff,
          (microseconds >> 8) & 0xff,
          microseconds & 0xff,
        ],
      },
      { tick: 0, order: 0, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] },
    ]),
  ]
  for (const track of tracks) {
    const events = [nameEvent(track.name)]
    if (track.program !== undefined) {
      events.push({
        tick: 0,
        order: 0,
        bytes: [0xc0 | track.channel, track.program & 0x7f],
      })
    }

    for (const note of track.notes) {
      const velocity = Math.max(1, Math.min(127, Math.round(note.velocity)))
      events.push(
        {
          tick: note.tick,
          order: 2,
          bytes: [0x90 | track.channel, note.note, velocity],
        },
        {
          tick: note.tick + Math.max(1, note.duration),
          order: 1,
          bytes: [0x80 | track.channel, note.note, 0],
        }
      )
    }

    chunks.push(trackChunk(events))
  }

  const header = Buffer.alloc(14)
  header.write('MThd', 0)
  header.writeUInt32BE(6, 4)
  header.writeUInt16BE(1, 8)
  header.writeUInt16BE(chunks.length, 10)
  header.writeUInt16BE(TICKS_PER_BEAT, 12)
  return Buffer.concat([header, ...chunks])
}
