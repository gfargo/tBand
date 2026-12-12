import { PADS, type PadId } from '../drums/pads.js'
import type { TrackKind } from '../engine/patch.js'
import {
  chordOn,
  noteName,
  romanNumeral,
  scaleNote,
  tonicNote,
  usesFlats,
  voiceChord,
  type ChordShape,
  type Key,
  type ScaleMode,
} from '../music/theory.js'

/**
The three rows of play keys, bottom row first. Seven keys a row, so a
diatonic scale fits one octave per row and chords cover every degree.
*/
export const PLAY_ROWS = ['zxcvbnm', 'asdfghj', 'qwertyu'] as const

export type KeySlot = { row: number; column: number }

const slots = new Map<string, KeySlot>()
for (const [row, letters] of PLAY_ROWS.entries()) {
  for (const [column, letter] of [...letters].entries()) {
    slots.set(letter, { row, column })
  }
}

export const slotForKey = (key: string): KeySlot | undefined =>
  slots.get(key.toLowerCase())

/**
Octave of the bottom row's first key, per track.
*/
export const BASE_OCTAVE: Record<Exclude<TrackKind, 'drums'>, number> = {
  bass: 2,
  chords: 3,
  lead: 4,
}

const CHORD_ROWS: readonly ChordShape[] = ['triad', 'seventh', 'sus4']

export type Musical = {
  key: Key
  scale: ScaleMode
  octave: number
}

export type Played =
  | { kind: 'pad'; pad: PadId; label: string }
  | { kind: 'notes'; notes: number[]; label: string }

const padsByKey = new Map(PADS.map((pad) => [pad.key, pad]))

/**
What a key plays on a track: a drum pad, one note or a voiced chord.
`previousChord` keeps chord changes smooth.
*/
export const playForKey = (
  kind: TrackKind,
  key: string,
  musical: Musical,
  previousChord?: readonly number[]
): Played | undefined => {
  if (kind === 'drums') {
    const pad = padsByKey.get(key.toLowerCase())
    return pad ? { kind: 'pad', pad: pad.id, label: pad.name } : undefined
  }

  const slot = slotForKey(key)
  if (!slot) {
    return undefined
  }

  const flats = usesFlats(musical.key)
  if (kind === 'chords') {
    const shape = CHORD_ROWS[slot.row]!
    const chord = chordOn(musical.key, slot.column, shape)
    const center =
      tonicNote(musical.key, BASE_OCTAVE.chords + musical.octave) + 7
    const notes = voiceChord(chord, center, previousChord)
    return { kind: 'notes', notes, label: chord.name }
  }

  const note = melodicNote(kind, slot, musical)
  return { kind: 'notes', notes: [note], label: noteName(note, flats) }
}

export const melodicNote = (
  kind: 'bass' | 'lead',
  slot: KeySlot,
  musical: Musical
): number => {
  const base = tonicNote(musical.key, BASE_OCTAVE[kind] + musical.octave)
  if (musical.scale === 'chromatic') {
    return base + slot.row * 7 + slot.column
  }

  return scaleNote(
    base + slot.row * 12,
    slot.column,
    musical.key.mode,
    musical.scale
  )
}

/**
Labels for every play key, for drawing the keyboard: row by row, bottom
row first.
*/
export const keyLabels = (kind: TrackKind, musical: Musical): string[][] => {
  if (kind === 'drums') {
    return PLAY_ROWS.map((letters) =>
      [...letters].map((letter) => padsByKey.get(letter)?.short ?? '')
    )
  }

  const flats = usesFlats(musical.key)
  return PLAY_ROWS.map((letters, row) =>
    [...letters].map((_, column) =>
      kind === 'chords'
        ? romanNumeral(musical.key, column, CHORD_ROWS[row]!)
        : noteName(melodicNote(kind, { row, column }, musical), flats)
    )
  )
}

/**
The chord each key plays on the chords track, by name ("Cm7"), row by row,
bottom row first, to show beside the Roman numerals.
*/
export const chordNames = (key: Key): string[][] =>
  PLAY_ROWS.map((letters, row) =>
    [...letters].map((_, column) => chordOn(key, column, CHORD_ROWS[row]!).name)
  )
