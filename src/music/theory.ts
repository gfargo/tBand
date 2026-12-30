import type { Scale } from '@gfargo/tsoundkit/scales'
/**
Keys, scales and chords. Everything here works in MIDI note numbers
(60 = middle C) and pitch classes (0 = C ... 11 = B).
*/
import { NOTE_NAMES } from '@gfargo/tsoundkit/instrument'

export type Mode = 'major' | 'minor'

export type ScaleMode = 'pentatonic' | 'diatonic' | 'chromatic'

export const SCALE_MODES: readonly ScaleMode[] = [
  'pentatonic',
  'diatonic',
  'chromatic',
]

export type Key = {
  /**
  Pitch class of the tonic, 0 = C.
  */
  root: number
  mode: Mode
}

const DIATONIC: Record<Mode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
}

const PENTATONIC: Record<Mode, readonly number[]> = {
  major: [0, 2, 4, 7, 9],
  minor: [0, 3, 5, 7, 10],
}

const CHROMATIC = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const

/**
Semitone offsets from the tonic for one octave of the scale.
*/
export const scaleSteps = (mode: Mode, scale: ScaleMode): readonly number[] => {
  if (scale === 'pentatonic') {
    return PENTATONIC[mode]
  }

  if (scale === 'chromatic') {
    return CHROMATIC
  }

  return DIATONIC[mode]
}

/**
The `index`-th note of the scale above `base` (a MIDI note on the tonic).
Index 0 is the tonic; indexes past the end climb into the next octave and
negative ones go below.
*/
export const scaleNote = (
  base: number,
  index: number,
  mode: Mode,
  scale: ScaleMode
): number => {
  const steps = scaleSteps(mode, scale)
  const octave = Math.floor(index / steps.length)
  const step = steps[index - octave * steps.length]!
  return base + octave * 12 + step
}

/**
The MIDI note of the tonic in `octave` (octave 4 holds middle C).
*/
export const tonicNote = (key: Key, octave: number): number =>
  (octave + 1) * 12 + key.root

/**
Move `note` to the nearest note of the scale. Ties go down.
*/
export const snapToScale = (
  note: number,
  key: Key,
  scale: ScaleMode
): number => {
  const steps = new Set(scaleSteps(key.mode, scale))
  for (let distance = 0; distance < 12; distance++) {
    for (const candidate of [note - distance, note + distance]) {
      if (steps.has((((candidate - key.root) % 12) + 12) % 12)) {
        return candidate
      }
    }
  }

  return note
}

/**
Which diatonic degree (0-6) a note falls on, after snapping it to the scale.
*/
export const degreeOf = (note: number, key: Key): number => {
  const snapped = snapToScale(note, key, 'diatonic')
  const pitchClass = (((snapped - key.root) % 12) + 12) % 12
  return DIATONIC[key.mode].indexOf(pitchClass)
}

const FLAT_NAMES = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const

/**
Keys whose scales are written with flats. Minor keys use their relative
major's spelling.
*/
const FLAT_MAJOR_ROOTS = new Set([5, 10, 3, 8, 1, 6])

export const usesFlats = (key: Key): boolean => {
  const major = key.mode === 'major' ? key.root : (key.root + 3) % 12
  return FLAT_MAJOR_ROOTS.has(major)
}

export const pitchName = (pitchClass: number, flats: boolean): string =>
  (flats ? FLAT_NAMES : NOTE_NAMES)[((pitchClass % 12) + 12) % 12]!

export const noteName = (note: number, flats = false): string =>
  `${pitchName(note, flats)}${Math.floor(note / 12) - 1}`

export const keyName = (key: Key): string =>
  `${pitchName(key.root, usesFlats(key))} ${key.mode}`

/**
The key a scale of any kind is played in: minor with a minor third, major
otherwise. What it plays is still kept to the scale itself.
*/
export const keyOfScale = ({ root, steps }: Scale): Key => ({
  root,
  mode: steps.includes(3) && !steps.includes(4) ? 'minor' : 'major',
})

/**
Parse "C", "f#", "Bb minor", "Am", "eb maj" and the like.
*/
export const parseKey = (text: string): Key | undefined => {
  const match =
    /^\s*(?<letter>[a-g])(?<accidental>[#b♭♯]?)\s*(?:(?<quality>m|min|minor|maj|major)\s*)?$/iv.exec(
      text
    )
  if (!match?.groups) {
    return undefined
  }

  const { groups } = match
  const letter = groups['letter']!.toUpperCase()
  let root = NOTE_NAMES.indexOf(letter as (typeof NOTE_NAMES)[number])
  const { accidental } = groups
  if (accidental === '#' || accidental === '♯') {
    root += 1
  } else if (accidental === 'b' || accidental === '♭') {
    root -= 1
  }

  const quality = (groups['quality'] ?? '').toLowerCase()
  const mode: Mode = ['m', 'min', 'minor'].includes(quality) ? 'minor' : 'major'
  return { root: (root + 12) % 12, mode }
}

export type ChordShape = 'triad' | 'seventh' | 'sus4'

export const CHORD_SHAPES: readonly ChordShape[] = ['triad', 'seventh', 'sus4']

/**
Pitch classes (relative to the key's tonic, may exceed 11) of the chord built
on `degree` from the notes of the key.
*/
const chordSteps = (key: Key, degree: number, shape: ChordShape): number[] => {
  const scale = DIATONIC[key.mode]
  const at = (index: number) => scale[index % 7]! + 12 * Math.floor(index / 7)
  if (shape === 'sus4') {
    return [at(degree), at(degree + 3), at(degree + 4)]
  }

  const triad = [at(degree), at(degree + 2), at(degree + 4)]
  return shape === 'seventh' ? [...triad, at(degree + 6)] : triad
}

const QUALITY_NAMES: Record<string, string> = {
  '4,7': '',
  '3,7': 'm',
  '3,6': 'dim',
  '4,8': 'aug',
  '4,7,11': 'maj7',
  '4,7,10': '7',
  '3,7,10': 'm7',
  '3,6,10': 'm7b5',
  '3,6,9': 'dim7',
  '3,7,11': 'mMaj7',
  '5,7': 'sus4',
  '6,7': 'sus#4',
  '5,6': 'sus4b5',
}

export type Chord = {
  name: string
  /**
  Pitch class of the root.
  */
  root: number
  /**
  Intervals above the root, in semitones.
  */
  intervals: number[]
}

export const chordOn = (key: Key, degree: number, shape: ChordShape): Chord => {
  const steps = chordSteps(key, degree, shape)
  const rootStep = steps[0]!
  const intervals = steps.map((step) => step - rootStep)
  const root = (key.root + rootStep) % 12
  const quality = QUALITY_NAMES[intervals.slice(1).join(',')] ?? '?'
  return {
    name: `${pitchName(root, usesFlats(key))}${quality}`,
    root,
    intervals,
  }
}

/**
Roman numeral for a chord on a degree, e.g. "ii" or "V7".
*/
export const romanNumeral = (
  key: Key,
  degree: number,
  shape: ChordShape
): string => {
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
  const chord = chordOn(key, degree, shape)
  const minor = chord.intervals[1] === 3
  let text = numerals[degree % 7]!
  if (minor) {
    text = text.toLowerCase()
  }

  // A sus chord has no third, so only its root's degree matters.
  if (shape !== 'sus4' && chord.intervals[2] === 6) {
    text += '°'
  }

  if (shape === 'seventh') {
    text += '7'
  } else if (shape === 'sus4') {
    text += 'sus'
  }

  return text
}

/**
Spread a chord across the keyboard: the root an octave below, then the
chord tones in the inversion closest to the previous chord, so changes move
smoothly instead of jumping. `center` is the MIDI note the voicing should
sit around.
*/
export const voiceChord = (
  chord: Chord,
  center: number,
  previous?: readonly number[]
): number[] => {
  const tones = chord.intervals.map((interval) => chord.root + interval)
  const candidates: number[][] = []
  for (let inversion = 0; inversion < tones.length; inversion++) {
    const rotated = [
      ...tones.slice(inversion),
      ...tones.slice(0, inversion).map((tone) => tone + 12),
    ]
    for (let octave = 2; octave <= 6; octave++) {
      const voicing = rotated.map((tone) => tone + octave * 12)
      // Keep inversions inside a sensible range around the centre.
      if (Math.abs(average(voicing) - center) <= 7) {
        candidates.push(voicing)
      }
    }
  }

  const target =
    previous && previous.length > 1 ? average(previous.slice(1)) : center
  let best = candidates[0] ?? tones.map((tone) => tone + 48)
  let bestScore = Infinity
  for (const voicing of candidates) {
    const score =
      Math.abs(average(voicing) - target) +
      Math.abs(average(voicing) - center) * 0.35
    if (!(score < bestScore)) {
      continue
    }

    bestScore = score
    best = voicing
  }

  // Double the root below the voicing.
  let bass = chord.root + 12 * Math.floor((best[0]! - 1) / 12)
  while (bass >= best[0]!) {
    bass -= 12
  }

  while (best[0]! - bass > 12) {
    bass += 12
  }

  return [bass, ...best]
}

const average = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length

export const midiToFrequency = (note: number): number =>
  440 * 2 ** ((note - 69) / 12)

export const frequencyToMidi = (frequency: number): number =>
  69 + 12 * Math.log2(frequency / 440)

/**
How far the tonic moves from one key to another, the short way round:
-6 to +6 semitones. A tritone goes down to a higher pitch class and up to a
lower one, so a tritone there and back comes home in the same octave.
*/
export const rootShift = (from: Key, to: Key): number => {
  const shift = ((((to.root - from.root + 6) % 12) + 12) % 12) - 6
  return shift === -6 && to.root < from.root ? 6 : shift
}

/**
The 12 steps above the tonic in the order a key change keeps: the notes of
the scale first, then the ones outside it, each low to high.
*/
const stepOrder = (mode: Mode): number[] => [
  ...DIATONIC[mode],
  ...CHROMATIC.filter((step) => !DIATONIC[mode].includes(step)),
]

/**
Move a note from one key to another by scale degree: a note on a step of
the key's scale lands on the same step of the new one, so the 3rd of C minor
becomes the 3rd of D major. A note outside the scale lands on the note
outside the new scale in the same place, so changing key and back always
gives the notes you had. The tonic moves the short way round.
*/
export const moveToKey = (note: number, from: Key, to: Key): number => {
  const relative = note - from.root
  const octave = Math.floor(relative / 12)
  const step = relative - octave * 12
  const target = stepOrder(to.mode)[stepOrder(from.mode).indexOf(step)]!
  const moved = from.root + rootShift(from, to) + octave * 12 + target
  return Math.min(127, Math.max(0, moved))
}
