import test from 'ava'
import { parseScale, playKey } from '@gfargo/tsoundkit/scales'
import { Band } from '../band/band.js'
import { chordNames, keyLabels, playForNote } from '../band/layout.js'
import { keyName, keyOfScale } from '../music/theory.js'
import { RATE } from './helpers.js'

const LEAD = 3

test.afterEach.always(() => {
  playKey.set('')
})

test.serial(
  'a scale is played in the major or minor key it is nearest',
  (t) => {
    const key = (text: string) => keyName(keyOfScale(parseScale(text)!))
    t.is(key('D celtic'), 'D minor')
    t.is(key('C harmonica 2nd'), 'G major')
    t.is(key('A blues'), 'A minor')
    t.is(key('D hijaz'), 'D major')
  }
)

test.serial('the band goes to the jam’s key, and plays only its notes', (t) => {
  const band = new Band(RATE)
  band.selectTrack(LEAD)
  playKey.set('D celtic')
  band.followPlayKey()
  const { key } = band.song
  t.is(keyName(key), 'D minor')
  t.is(playKey.text, 'D celtic', 'going there does not change it')
  t.deepEqual(playForNote('lead', 70, key), {
    kind: 'notes',
    notes: [69],
    label: 'A4',
  })
  // General MIDI's open hi-hat, a B♭ on a keyboard, stays a drum.
  t.is(playForNote('drums', 46, key)?.kind, 'pad')
  const labels = keyLabels('lead', { key, scale: 'diatonic', octave: 0 })
  t.false(labels.flat().some((label) => label.startsWith('Bb')))
  t.true(labels.flat().some((label) => label.startsWith('A')))
  // B♭ D F has no B♭ to stand on.
  t.false(
    chordNames(key)
      .flat()
      .some((name) => name.startsWith('Bb'))
  )
  t.is(chordNames(key)[0]![0], 'Dm')
})

test.serial('changing the key in the band changes the jam’s', (t) => {
  const band = new Band(RATE)
  const shared: string[] = []
  band.onShareKey((name) => {
    shared.push(name)
    playKey.set(name)
  })

  band.setKey({ root: 7, mode: 'major' })
  t.deepEqual(shared, [], 'the jam is in no key')
  playKey.set('D celtic')
  band.followPlayKey()
  band.setKey({ root: 9, mode: 'minor' })
  t.deepEqual(shared, ['A minor'])
  band.undoKey()
  t.deepEqual(shared, ['A minor', 'D minor'])
})

test.serial(
  'the notes heard are those held on tracks that are not muted',
  (t) => {
    const band = new Band(RATE)
    band.selectTrack(LEAD)
    t.deepEqual(band.engine.notes, [])
    band.engine.now({ type: 'noteOn', track: LEAD, note: 69, velocity: 1 })
    band.engine.render(512)
    t.deepEqual(band.engine.notes, [69])
    band.engine.tracks[LEAD]!.muted = true
    t.deepEqual(band.engine.notes, [])
    band.engine.tracks[LEAD]!.muted = false
    band.engine.tracks[0]!.soloed = true
    t.deepEqual(band.engine.notes, [])
  }
)
