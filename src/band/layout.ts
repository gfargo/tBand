import { chordName } from '@gfargo/tsoundkit/chords'
import { playKey } from '@gfargo/tsoundkit/scales'
import { padForNote } from '../convert/from-midi.js'
import { PADS, type Pad, type PadId } from '../drums/pads.js'
import type { TrackKind } from '../engine/patch.js'
import {
  chordOn,
  noteName,
  romanNumeral,
  scaleNote,
  tonicNote,
  usesFlats,
  voiceChord,
  type Chord,
  type ChordShape,
  type Key,
  type ScaleMode,
} from '../music/theory.js'

/**
The keyboard layouts tBand knows. The play keys sit in the same places on
each, so the rows and the drum pads stay where they are on the keyboard.
*/
export const LAYOUTS = ['qwerty', 'qwertz', 'azerty', 'dvorak'] as const

export type Layout = (typeof LAYOUTS)[number]

/**
Each layout's three rows of play keys, bottom row first: the letters on the
keys QWERTY calls Z-M, A-J and Q-U. Seven keys a row, so a diatonic scale
fits one octave per row and chords cover every degree. QWERTZ swaps Y and Z;
AZERTY swaps A and Q, and Z and W, and has a comma where QWERTY has M.
*/
export const LAYOUT_ROWS: Readonly<Record<Layout, readonly string[]>> = {
  qwerty: ['zxcvbnm', 'asdfghj', 'qwertyu'],
  qwertz: ['yxcvbnm', 'asdfghj', 'qwertzu'],
  azerty: ['wxcvbn,', 'qsdfghj', 'azertyu'],
  dvorak: [';qjkxbm', 'aoeuidh', "',.pyfg"],
}

/**
The QWERTY rows, which name a key by its place: the drum pads' keys are
written this way.
*/
export const PLAY_ROWS = LAYOUT_ROWS.qwerty

export type KeySlot = { row: number; column: number }

const slotsOf = (rows: readonly string[]) => {
  const slots = new Map<string, KeySlot>()
  for (const [row, letters] of rows.entries()) {
    for (const [column, letter] of [...letters].entries()) {
      slots.set(letter, { row, column })
    }
  }

  return slots
}

const QWERTY_SLOTS = slotsOf(PLAY_ROWS)

let current: Layout = 'qwerty'
let slots = QWERTY_SLOTS

/**
Play with this layout's keys from now on. The `layout` setting does this
once, as tBand starts.
*/
export const setLayout = (next: Layout): void => {
  current = next
  slots = slotsOf(LAYOUT_ROWS[next])
}

export const currentLayout = (): Layout => current

/**
The play keys in the current layout, row by row, bottom row first.
*/
export const playRows = (): readonly string[] => LAYOUT_ROWS[current]

export const slotForKey = (key: string): KeySlot | undefined =>
  slots.get(key.toLowerCase())

/**
The key in the current layout at the place a QWERTY play key names, such as
`w` for `z` on AZERTY.
*/
export const keyAt = (
  qwerty: string,
  layout: Layout = currentLayout()
): string => {
  const slot = QWERTY_SLOTS.get(qwerty)
  return slot === undefined
    ? qwerty
    : LAYOUT_ROWS[layout][slot.row]![slot.column]!
}

/**
The key that plays a drum pad in the current layout.
*/
export const padKey = (pad: Pad): string => keyAt(pad.key)

/**
The drum pad a key plays in the current layout, if any.
*/
export const padForKey = (key: string): Pad | undefined => {
  const slot = slotForKey(key)
  const qwerty =
    slot === undefined ? undefined : PLAY_ROWS[slot.row]![slot.column]
  return PADS.find((pad) => pad.key === qwerty)
}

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

/**
A chord's name, or that of what it comes to when the jam's key moves some of
its notes.
*/
const nameInKey = (chord: Chord): string => {
  const notes = chord.intervals.map((step) => 60 + chord.root + step)
  return notes.every((note) => playKey.has(note))
    ? chord.name
    : (chordName(playKey.fitAll(notes)) ?? chord.name)
}

export type Played =
  | { kind: 'pad'; pad: PadId; label: string }
  | { kind: 'notes'; notes: number[]; label: string }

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
    const pad = padForKey(key)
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
    const notes = playKey.fitAll(voiceChord(chord, center, previousChord))
    return { kind: 'notes', notes, label: nameInKey(chord) }
  }

  const note = melodicNote(kind, slot, musical)
  return { kind: 'notes', notes: [note], label: noteName(note, flats) }
}

/**
What a note from a MIDI keyboard plays on a track: the drum pad General MIDI
gives it, if any, or the note itself, or the nearest one in the jam's key. The
song's scale, the octave keys and the chords are for the letter keys, which
have too few keys for every note.
*/
export const playForNote = (
  kind: TrackKind,
  struck: number,
  key: Key
): Played | undefined => {
  if (kind !== 'drums') {
    const note = playKey.fit(struck)
    return {
      kind: 'notes',
      notes: [note],
      label: noteName(note, usesFlats(key)),
    }
  }

  const id = padForNote(struck)
  const pad = PADS.find((each) => each.id === id)
  return pad && { kind: 'pad', pad: pad.id, label: pad.name }
}

export const melodicNote = (
  kind: 'bass' | 'lead',
  slot: KeySlot,
  musical: Musical
): number => {
  const base = tonicNote(musical.key, BASE_OCTAVE[kind] + musical.octave)
  if (musical.scale === 'chromatic') {
    return playKey.fit(base + slot.row * 7 + slot.column)
  }

  return playKey.fit(
    scaleNote(
      base + slot.row * 12,
      slot.column,
      musical.key.mode,
      musical.scale
    )
  )
}

/**
Labels for every play key, for drawing the keyboard: row by row, bottom
row first.
*/
export const keyLabels = (kind: TrackKind, musical: Musical): string[][] => {
  if (kind === 'drums') {
    return playRows().map((letters) =>
      [...letters].map((letter) => padForKey(letter)?.short ?? '')
    )
  }

  const flats = usesFlats(musical.key)
  return playRows().map((letters, row) =>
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
  playRows().map((letters, row) =>
    [...letters].map((_, column) =>
      nameInKey(chordOn(key, column, CHORD_ROWS[row]!))
    )
  )
