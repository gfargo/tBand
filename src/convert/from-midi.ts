import { DRUM_CHANNEL } from '@gfargo/tsoundkit/midi'
import { PADS, type PadId } from '../drums/pads.js'
import type { TrackKind } from '../engine/patch.js'
import { snapToScale, type Key, type ScaleMode } from '../music/theory.js'
import { BAR_TICKS, PPQ, type RecordedEvent } from '../song/song.js'
import type { MidiFile, MidiFileNote } from './midi-file.js'
import type { Converted } from './to-song.js'

/**
Longest loop a MIDI file sets, in bars, when there's no loop yet.
*/
export const MAX_IMPORTED_BARS = 32

/**
The notes of one track chunk on one channel: a part, as a sequencer shows
it.
*/
export type MidiPart = {
  name: string
  /**
  On channel 10, the General MIDI drum channel.
  */
  drums: boolean
  notes: MidiFileNote[]
}

/**
General MIDI drum notes for each pad: the ones tPiano, tDrums and tBand
write first, then the near ones other programs use.
*/
const DRUM_NOTES = new Map<number, PadId>([
  ...PADS.map((pad): [number, PadId] => [pad.midi, pad.id]),
  [35, 'kick'],
  [40, 'snare'],
  [44, 'closedHat'],
  [41, 'lowTom'],
  [43, 'lowTom'],
  [48, 'highTom'],
  [52, 'crash'],
  [55, 'crash'],
  [57, 'crash'],
  [53, 'ride'],
  [59, 'ride'],
])

export const padForNote = (note: number): PadId | undefined =>
  DRUM_NOTES.get(note)

const TRACK_WORDS: Record<TrackKind, RegExp> = {
  drums: /drum|beat|kit|perc/iv,
  bass: /bass/iv,
  chords: /chord|piano|keys|pad|organ/iv,
  lead: /lead|melody|synth|solo/iv,
}

/**
The file's parts: each track chunk's notes, one part per channel, in file
order.
*/
export const midiParts = (file: MidiFile): MidiPart[] => {
  const parts = new Map<string, MidiPart>()
  const list: MidiPart[] = []
  for (const note of file.notes) {
    const id = `${note.track}:${note.channel}`
    let part = parts.get(id)
    if (part === undefined) {
      const name = file.trackNames[note.track]
      part = {
        name: name ?? `Channel ${note.channel + 1}`,
        drums: note.channel === DRUM_CHANNEL,
        notes: [],
      }
      parts.set(id, part)
      list.push(part)
    }

    part.notes.push(note)
  }

  // In file order: by track, then channel.
  list.sort((a, b) => {
    const [first, second] = [a.notes[0]!, b.notes[0]!]
    return first.track === second.track
      ? first.channel - second.channel
      : first.track - second.track
  })
  // Two parts with one name (a track on two channels) say which is which.
  // Count first: renaming one along the way would leave the last bare.
  const uses = new Map<string, number>()
  for (const { name } of list) {
    uses.set(name, (uses.get(name) ?? 0) + 1)
  }

  for (const part of list) {
    if (uses.get(part.name)! > 1) {
      part.name = `${part.name} (channel ${part.notes[0]!.channel + 1})`
    }
  }

  return list
}

/**
The parts that can go on a track of this kind: drum parts on the drums
track, the others on the rest.
*/
export const partsFor = (
  parts: readonly MidiPart[],
  kind: TrackKind
): MidiPart[] => parts.filter((part) => part.drums === (kind === 'drums'))

/**
The part to start on for a track: one named for the track's kind, as
tBand names its exported tracks ("Bass (Round Sub)"), or the first.
*/
export const defaultPart = (
  parts: readonly MidiPart[],
  kind: TrackKind
): number =>
  Math.max(
    0,
    parts.findIndex((part) => TRACK_WORDS[kind].test(part.name))
  )

export type MidiPlacement = {
  /**
  The loop's length in ticks, or 0 when there's no loop yet.
  */
  loopTicks: number
  /**
  Grid to snap starts to, in ticks (0 = as in the file).
  */
  grid: number
  /**
  Longest loop the file sets, in bars, when there's no loop yet
  (MAX_IMPORTED_BARS unless set).
  */
  maxBars?: number
}

export type MidiMusical = {
  key: Key
  scale: ScaleMode
  /**
  Move notes into the song's scale, or keep them as in the file.
  */
  snap: 'scale' | 'chromatic'
}

export type Imported = Converted & {
  /**
  Drum notes with no pad, left out.
  */
  unknown: number
}

/**
The loop a file sets: its length rounded up to whole bars, from 1 to
MAX_IMPORTED_BARS.
*/
export const fileLoopTicks = (file: MidiFile): number => {
  const ticks = (file.end * PPQ) / file.ticksPerBeat
  // A note a hair past the bar line doesn't make the loop a bar longer.
  const bars = Math.ceil((ticks - PPQ / 16) / BAR_TICKS)
  return Math.min(MAX_IMPORTED_BARS, Math.max(1, bars)) * BAR_TICKS
}

/**
Notes from a MIDI file as events on a track: drum notes as hits on their
pads, other notes as notes, snapped to the scale when asked, and notes
that start together and last as long as each other as one chord. They go
on the loop from its top; with no loop yet the file sets its length, and
notes past the loop are left out.
*/
export const midiToEvents = (
  file: MidiFile,
  notes: readonly MidiFileNote[],
  kind: TrackKind,
  options: MidiMusical & MidiPlacement
): Imported => {
  const loopTicks =
    options.loopTicks > 0
      ? options.loopTicks
      : Math.min(
          fileLoopTicks(file),
          (options.maxBars ?? MAX_IMPORTED_BARS) * BAR_TICKS
        )
  const scale = PPQ / file.ticksPerBeat
  const snapTick = (tick: number) =>
    options.grid > 0
      ? Math.round(tick / options.grid) * options.grid
      : Math.round(tick)
  let dropped = 0
  let unknown = 0
  const events: RecordedEvent[] = []
  const chords = new Map<string, RecordedEvent>()
  for (const note of notes) {
    // A note snapped onto the loop's end wraps to its top, as playing does.
    const tick = snapTick(note.tick * scale)
    if (note.tick * scale >= loopTicks) {
      dropped++
      continue
    }

    const at = tick % loopTicks
    const velocity = Math.min(1, Math.max(0, note.velocity / 127))
    if (kind === 'drums') {
      const pad = padForNote(note.note)
      if (pad === undefined) {
        unknown++
        continue
      }

      events.push({ tick: at, length: 0, velocity, pad, cycle: -1 })
      continue
    }

    const pitch =
      options.snap === 'scale'
        ? snapToScale(note.note, options.key, options.scale)
        : note.note
    const length = Math.min(
      loopTicks,
      Math.max(1, Math.round(note.duration * scale))
    )
    const id = `${at}:${length}`
    const chord = chords.get(id)
    if (chord === undefined) {
      const event: RecordedEvent = {
        tick: at,
        length,
        velocity,
        notes: [Math.min(127, Math.max(0, pitch))],
        cycle: -1,
      }
      chords.set(id, event)
      events.push(event)
    } else if (!chord.notes!.includes(pitch)) {
      chord.notes = [...chord.notes!, pitch].toSorted((a, b) => a - b)
      chord.velocity = Math.max(chord.velocity, velocity)
    }
  }

  events.sort((a, b) => a.tick - b.tick)
  return { events, loopTicks, dropped, folded: 0, unknown }
}
