import test from 'ava'
import {
  CHORD_SHAPES,
  chordOn,
  degreeOf,
  keyName,
  noteName,
  parseKey,
  romanNumeral,
  scaleNote,
  snapToScale,
  tonicNote,
  voiceChord,
} from '../music/theory.js'

const cMinor = { root: 0, mode: 'minor' } as const
const gMajor = { root: 7, mode: 'major' } as const

test('scale notes climb the scale and wrap into the next octave', (t) => {
  const base = tonicNote(cMinor, 4)
  t.is(base, 60)
  const pentatonic = [0, 1, 2, 3, 4, 5].map((index) =>
    scaleNote(base, index, 'minor', 'pentatonic')
  )
  t.deepEqual(pentatonic, [60, 63, 65, 67, 70, 72])
  t.is(scaleNote(base, 7, 'minor', 'diatonic'), 72)
})

test('snapping keeps notes in the scale', (t) => {
  t.true([60, 63].includes(snapToScale(61, cMinor, 'pentatonic')))
  t.is(snapToScale(64, cMinor, 'diatonic'), 63)
  t.is(snapToScale(66, cMinor, 'chromatic'), 66)
})

test('chords are built on scale degrees', (t) => {
  t.is(chordOn(gMajor, 0, 'triad').name, 'G')
  t.is(chordOn(gMajor, 1, 'triad').name, 'Am')
  t.is(chordOn(cMinor, 0, 'seventh').name, 'Cm7')
  t.is(romanNumeral(gMajor, 4, 'triad'), 'V')
  // Sus chords on the odd degrees have names too.
  t.is(chordOn(gMajor, 3, 'sus4').name, 'Csus#4')
  t.is(chordOn(gMajor, 6, 'sus4').name, 'F#sus4b5')
  t.is(degreeOf(67, cMinor), 4)
})

test('voicings stay close to the last chord', (t) => {
  const first = voiceChord(chordOn(cMinor, 0, 'triad'), 55)
  const second = voiceChord(chordOn(cMinor, 3, 'triad'), 55, first)
  const top = (notes: number[]) => notes.at(-1)!
  t.true(Math.abs(top(second) - top(first)) <= 7)
})

test('keys parse in the usual spellings', (t) => {
  t.deepEqual(parseKey('C minor'), cMinor)
  t.deepEqual(parseKey('F#'), { root: 6, mode: 'major' })
  t.deepEqual(parseKey('Bbm'), { root: 10, mode: 'minor' })
  t.is(parseKey('H'), undefined)
  t.is(keyName(parseKey('Eb')!), 'Eb major')
  t.is(noteName(61, true), 'Db4')
})

test('every chord on the keys has a name', (t) => {
  for (let root = 0; root < 12; root++) {
    for (const mode of ['major', 'minor'] as const) {
      for (const shape of CHORD_SHAPES) {
        for (let degree = 0; degree < 7; degree++) {
          t.false(chordOn({ root, mode }, degree, shape).name.includes('?'))
        }
      }
    }
  }
})
