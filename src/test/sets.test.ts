import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setImmediate } from 'node:timers'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import { decodeWav } from '@gfargo/tsoundkit/wav'
import {
  eventually,
  peakOf,
  sine,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import { Band } from '../band/band.js'
import { PADS } from '../drums/pads.js'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import { bounceSong } from '../song/export.js'
import { BAR_TICKS, parseSong, serializeSong, type Song } from '../song/song.js'
import { drumSounds } from '../sounds/drums.js'
import { LIBRARY } from '../sounds/library.js'
import { sanitizeSound } from '../sounds/sanitize.js'
import {
  loadSet,
  loadSongSets,
  noteSamples,
  setSound,
  setsFor,
} from '../sounds/sets.js'
import { soundsFor } from '../sounds/user-kits.js'
import { parametersFor } from '../ui/parameters.js'
import { advance, RATE } from './helpers.js'

// Every set in these tests goes in a folder of their own, as tSampler would
// save them in the shared one.
const slices = temporaryFolder('tband-sets-')
process.env['TSOUNDKIT_SLICES_DIR'] = slices

const TWEAK = { tune: 0, decay: 1, level: 1, pan: 0 }

/**
Save a set whose slices are `sounds`, one after another in the take.
*/
const saveSet = (
  name: string,
  sounds: Float32Array[],
  {
    kind,
    notes,
    loops,
  }: {
    kind?: SliceKind
    notes?: Array<number | undefined>
    loops?: Array<{ start: number; end: number } | undefined>
  } = {}
): string => {
  let length = 0
  for (const sound of sounds) {
    length += sound.length
  }

  const data = new Float32Array(length)
  const markers: number[] = []
  let at = 0
  for (const sound of sounds) {
    if (at > 0) {
      markers.push(at)
    }

    data.set(sound, at)
    at += sound.length
  }

  return saveSliceSet(
    name,
    { data, sampleRate: RATE, trim: { start: 0, end: data.length }, markers },
    { directory: slices, replace: true, kind, notes, loops }
  ).folder
}

/**
A hit that's easy to tell from the others: a short burst at its own pitch.
*/
const hit = (index: number) => sine(200 + index * 150, 0.05, RATE, 0.8)

const render = (band: Band, seconds: number) => {
  let peak = 0
  const frames = Math.round(seconds * RATE)
  for (let done = 0; done < frames; done += 441) {
    peak = Math.max(peak, peakOf(band.engine.render(441)))
  }

  return peak
}

/**
A band on `kind`'s track playing the set `name`.
*/
const playing = (kind: TrackKind, name: string): Band => {
  const band = new Band(RATE)
  band.selectTrack(['drums', 'bass', 'chords', 'lead'].indexOf(kind))
  const sound = band.sounds().find((each) => each.name === `Set: ${name}`)
  if (sound === undefined) {
    throw new Error(`${name} isn't in the ${kind} list`)
  }

  band.setSound(sound)
  return band
}

const recordedOn = (track: number, notes: number[]): Song => {
  const song = parseSong('{"app":"tband"}')
  song.loopTicks = BAR_TICKS
  song.tracks[track]!.layers = [
    { events: [{ tick: 0, length: 192, velocity: 0.9, notes, cycle: -1 }] },
  ]
  return song
}

test('the sound lists end with the sets each track can play', (t) => {
  saveSet('list-hits', [hit(0), hit(1)])
  saveSet('list-hum', [sine(220, 0.3, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const drums = new Set(soundsFor('drums').map((sound) => sound.name))
  t.true(drums.has('Set: list-hits'))
  t.false(drums.has('Set: list-hum'))
  // Bass, chords and lead take any set, instrument sets first.
  for (const kind of ['bass', 'chords', 'lead'] as const) {
    const names = soundsFor(kind).map((sound) => sound.name)
    t.deepEqual(
      names.slice(0, LIBRARY[kind].length),
      LIBRARY[kind].map((sound) => sound.name)
    )
    t.true(names.indexOf('Set: list-hum') < names.indexOf('Set: list-hits'))
    t.is(setsFor(kind).at(-1)?.kind, 'hits')
  }

  const hum = soundsFor('lead').find((sound) => sound.name === 'Set: list-hum')!
  t.is(hum.sampleSet, 'list-hum')
  t.is(hum.sampleMode, 'pitched')
  // Described the way every app's set picker describes a set.
  t.is(hum.description, 'instrument, 1 slice, at A3')
})

test(', and . reach a set like any other sound', (t) => {
  saveSet('step-hum', [sine(220, 0.3, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const band = new Band(RATE)
  band.selectTrack(3)
  const list = band.sounds()
  const index = list.findIndex((sound) => sound.name === 'Set: step-hum')
  band.setSound(list[index - 1]!)
  band.stepSound(1)
  t.is(band.trackState.sound.sampleSet, 'step-hum')
  t.is(band.message, 'Lead: Set: step-hum')
  band.stepSound(-1)
  t.is(band.trackState.sound.sampleSet, undefined)
})

// Alone: the other tests here let go of sets this one is reading.
test.serial(
  'with a worker, , and . read a set off the main thread and land on it once read',
  async (t) => {
    saveSet('worker-hum', [sine(220, 0.3, RATE)], {
      kind: 'instrument',
      notes: [57],
    })
    const worker = createAudioWorker()
    t.teardown(async () => worker.close())
    const band = new Band(RATE, undefined, { worker })
    band.selectTrack(3)
    const list = band.sounds()
    const index = list.findIndex((sound) => sound.name === 'Set: worker-hum')
    const before = list[index - 1]!
    band.setSound(before)
    band.stepSound(1)
    // The track keeps its sound until the set is read.
    t.is(band.trackState.sound.name, before.name)
    t.is(band.message, 'Lead: reading Set: worker-hum…')
    t.true(
      await eventually(() => band.trackState.sound.sampleSet === 'worker-hum', {
        ms: 10_000,
      })
    )
    t.is(band.message, 'Lead: Set: worker-hum')
    // Pressed twice before the first set is read: it steps on from the set
    // on its way, not from the sound still playing.
    band.stepSound(-1)
    t.is(band.trackState.sound.name, before.name)
    band.stepSound(1)
    band.stepSound(1)
    t.true(
      await eventually(
        () =>
          band.trackState.sound.name === list[(index + 1) % list.length]!.name
      )
    )
  }
)

test(', and . step over a set that can’t be played', (t) => {
  // Newest first: these three lead the lead track's sets.
  const now = Date.now() / 1000
  for (const [index, name] of ['walk-1', 'walk-2', 'walk-3'].entries()) {
    const folder = saveSet(name, [sine(220, 0.3, RATE)], {
      kind: 'instrument',
      notes: [57],
    })
    fs.utimesSync(
      path.join(folder, 'slices.json'),
      now + 300 - index,
      now + 300 - index
    )
    if (name === 'walk-2') {
      fs.rmSync(path.join(folder, '01.wav'))
    }
  }

  const band = playing('lead', 'walk-1')
  band.stepSound(1)
  t.is(band.trackState.sound.sampleSet, 'walk-3')
  t.is(band.message, 'Lead: Set: walk-3')
  band.stepSound(-1)
  t.is(band.trackState.sound.sampleSet, 'walk-1')
})

test('a set of hits plays its slices on the pads, in pad order', (t) => {
  const hits = Array.from({ length: 14 }, (_, index) => hit(index))
  const folder = saveSet('pads', hits)
  // A slice that can't be read leaves its own pad on the built-in sound.
  fs.rmSync(path.join(folder, '02.wav'))
  const band = playing('drums', 'pads')
  t.regex(band.message ?? '', /^Drums: Set: pads; skipped pads: 02\.wav: /v)
  const { sound } = band.trackState
  t.is(sound.drumKit, 'Set: pads')
  t.is(sound.sampleSet, 'pads')
  const kick = drumSounds('Set: pads', 'kick', TWEAK)
  t.is(kick.length, hits[0]!.length)
  t.true(Math.abs(kick[100]! - hits[0]![100]!) < 0.01)
  t.deepEqual(
    drumSounds('Set: pads', 'snare', TWEAK),
    drumSounds('Circuit', 'snare', TWEAK)
  )
  // The twelfth slice is on the last pad, and slices 13 and 14 are left out.
  for (const [index, pad] of PADS.entries()) {
    if (index === 1) {
      continue
    }

    t.is(
      drumSounds('Set: pads', pad.id, TWEAK).length,
      hits[index]!.length,
      pad.id
    )
  }

  // Pads play the slices, with their tweaks.
  band.keyDown('z')
  t.true(render(band, 0.05) > 0.05)
  band.keyUp('z')
  const tuned = drumSounds('Set: pads', 'kick', { ...TWEAK, tune: 12 })
  t.true(Math.abs(tuned.length - kick.length / 2) < 4)
})

test('a set with fewer slices than pads keeps the built-in sounds on the rest', (t) => {
  saveSet('two-hits', [hit(0), hit(1)])
  playing('drums', 'two-hits')
  t.is(drumSounds('Set: two-hits', 'snare', TWEAK).length, hit(1).length)
  t.deepEqual(
    drumSounds('Set: two-hits', 'crash', TWEAK),
    drumSounds('Circuit', 'crash', TWEAK)
  )
})

test('a set plays as its own kit, whatever kit a file names', (t) => {
  saveSet('kit-name-hits', [sine(900, 0.2, RATE)])
  const circuit = drumSounds('Circuit', 'kick', TWEAK)
  const sound = {
    ...setSound({ name: 'kit-name-hits', kind: 'hits', slices: 1 }, 'drums'),
    drumKit: 'Circuit',
  }
  t.true(loadSet(sound, RATE).loaded)
  t.is(sound.drumKit, 'Set: kit-name-hits')
  t.is(drumSounds('Set: kit-name-hits', 'kick', TWEAK).length, 0.2 * RATE)
  t.deepEqual(drumSounds('Circuit', 'kick', TWEAK), circuit)
})

test('bass plays a set pitched to each note', (t) => {
  saveSet('bass-hum', [sine(110, 1, RATE)], { kind: 'instrument', notes: [45] })
  const band = playing('bass', 'bass-hum')
  const { sound } = band.trackState
  t.is(sound.sampleMode, 'pitched')
  // An octave down is the slice at half speed: twice as long.
  t.is(noteSamples(sound, 33, RATE)!.length, 2 * RATE)
  t.is(noteSamples(sound, 45, RATE)!.length, RATE)
  // Out of the slice's reach, nothing plays.
  t.is(noteSamples(sound, 45 + 40, RATE), undefined)

  band.keyDown('z')
  t.true(render(band, 0.2) > 0.05)
  t.is(band.engine.tracks[1]!.voicesActive, 1)
  band.keyUp('z')
  // Let go, it fades out over the release.
  render(band, 1)
  t.is(band.engine.tracks[1]!.voicesActive, 0)
})

test('a slice with a loop keeps ringing while its key is held', (t) => {
  // A short slice whose middle repeats for as long as the note is held.
  const sound = sine(110, 0.3, RATE)
  saveSet('bass-loop', [sound], {
    kind: 'instrument',
    notes: [45],
    loops: [{ start: Math.round(0.1 * RATE), end: Math.round(0.25 * RATE) }],
  })
  const band = playing('bass', 'bass-loop')
  band.keyDown('z')
  render(band, 0.5)
  // Long past the slice's end, it still sounds.
  t.is(band.engine.tracks[1]!.voicesActive, 1)
  t.true(render(band, 0.2) > 0.05)
  band.keyUp('z')
  render(band, 1)
  t.is(band.engine.tracks[1]!.voicesActive, 0)
})

test('a slice without a loop plays once, however long its key is held', (t) => {
  saveSet('bass-once', [sine(110, 0.3, RATE)], {
    kind: 'instrument',
    notes: [45],
  })
  const band = playing('bass', 'bass-once')
  band.keyDown('z')
  render(band, 0.7)
  t.is(band.engine.tracks[1]!.voicesActive, 0)
  band.keyUp('z')
})

// Serial, so no other test's band changes the sets while this one waits.
test.serial(
  'the notes a track plays from a set are pitched before they play',
  async (t) => {
    saveSet('warm-hum', [sine(220, 0.5, RATE)], {
      kind: 'instrument',
      notes: [57],
    })
    saveSet('warm-other', [sine(330, 0.5, RATE)], {
      kind: 'instrument',
      notes: [57],
    })
    const band = new Band(RATE, recordedOn(3, [57, 60, 64]))
    band.selectTrack(3)
    const track = band.engine.tracks[3]!
    const source = track.noteSamples
    const made = new Map<string, Float32Array | undefined>()
    track.noteSamples = (sound, note, sampleRate) => {
      const samples = source(sound, note, sampleRate)
      made.set(`${sound.sampleSet} ${note}`, samples)
      return samples
    }

    const sets = band.sounds()
    // A set changed straight away stops the warm-up for the one before.
    band.setSound(sets.find((sound) => sound.name === 'Set: warm-other')!)
    band.setSound(sets.find((sound) => sound.name === 'Set: warm-hum')!)
    t.is(made.size, 0)
    // The warm-up goes on between other work: wait for it.
    for (let turns = 0; made.size < 3 && turns < 1000; turns++) {
      // eslint-disable-next-line no-await-in-loop -- one turn at a time
      await new Promise((resolve) => {
        setImmediate(resolve)
      })
    }

    t.deepEqual(
      new Set(made.keys()),
      new Set(['warm-hum 57', 'warm-hum 60', 'warm-hum 64'])
    )
    // Already made: playing the note takes the one kept.
    const kept = made.get('warm-hum 60')
    t.truthy(kept)
    t.is(noteSamples(band.trackState.sound, 60, RATE), kept)
  }
)

test('chords play one slice for each note of the chord', (t) => {
  saveSet('pad-hum', [sine(262, 1, RATE)], { kind: 'instrument', notes: [60] })
  const band = playing('chords', 'pad-hum')
  band.keyDown('z')
  render(band, 0.1)
  const notes = band.heldNotes().size
  t.true(notes >= 3)
  t.is(band.engine.tracks[2]!.voicesActive, notes)
  band.keyUp('z')
})

test('a mono sound plays one slice at a time', (t) => {
  saveSet('mono-hum', [sine(220, 1, RATE)], { kind: 'instrument', notes: [57] })
  const band = playing('lead', 'mono-hum')
  band.trackState.sound.synth!.mono = true
  band.soundEdited()
  band.keyDown('z')
  render(band, 0.05)
  band.keyDown('x')
  render(band, 0.05)
  t.is(band.engine.tracks[3]!.voicesActive, 1)
  band.trackState.sound.synth!.mono = false
  band.soundEdited()
  band.keyDown('c')
  render(band, 0.05)
  t.is(band.engine.tracks[3]!.voicesActive, 2)
  band.releaseAll()
})

test('a mono sound cuts the last note’s release short', (t) => {
  saveSet('mono-tail', [sine(220, 3, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const band = playing('lead', 'mono-tail')
  band.trackState.sound.synth!.mono = true
  band.trackState.sound.synth!.ampEnv.release = 2
  band.soundEdited()
  band.keyDown('z')
  render(band, 0.05)
  band.keyUp('z')
  render(band, 0.05)
  // Still fading over its two-second release when the next note comes.
  t.is(band.engine.tracks[3]!.voicesActive, 1)
  band.keyDown('x')
  render(band, 0.05)
  t.is(band.engine.tracks[3]!.voicesActive, 1)
  band.releaseAll()
})

test('keys mode puts slice 1 on C3 and the rest on the keys above', (t) => {
  const sounds = [
    sine(200, 0.1, RATE),
    sine(300, 0.2, RATE),
    sine(400, 0.3, RATE),
  ]
  saveSet('keys-hits', sounds)
  const band = playing('lead', 'keys-hits')
  const { sound } = band.trackState
  sound.sampleMode = 'keys'
  t.is(noteSamples(sound, 48, RATE)!.length, sounds[0]!.length)
  t.is(noteSamples(sound, 49, RATE)!.length, sounds[1]!.length)
  t.is(noteSamples(sound, 50, RATE)!.length, sounds[2]!.length)
  t.is(noteSamples(sound, 51, RATE), undefined)
  t.is(noteSamples(sound, 47, RATE), undefined)
  // Pitched, a set of hits plays its first slice from middle C.
  sound.sampleMode = 'pitched'
  t.is(noteSamples(sound, 60, RATE)!.length, sounds[0]!.length)
})

test('the Sound screen shapes how a set plays, not a synth it has none of', (t) => {
  saveSet('screen-hum', [sine(220, 0.3, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const band = playing('lead', 'screen-hum')
  const { sound } = band.trackState
  const ids = parametersFor(sound).map((parameter) => parameter.id)
  t.deepEqual(ids.slice(0, 4), [
    'sampleMode',
    'ampEnv.release',
    'velocity',
    'mono',
  ])
  t.false(ids.some((id) => id.startsWith('osc1')))
  t.true(ids.includes('fx.drive'))
  const mode = parametersFor(sound)[0]!
  t.is(mode.format(sound), 'pitched')
  mode.change(sound, 1, false)
  t.is(sound.sampleMode, 'keys')
  // Put back as the set's list entry has it.
  mode.copy(sound, band.savedSound()!)
  t.is(sound.sampleMode, 'pitched')
  t.true(
    parametersFor(LIBRARY.lead[0]!).some((parameter) => parameter.id === 'mono')
  )
})

test('a song keeps its sets by name and plays them when opened again', (t) => {
  saveSet('song-hum', [sine(220, 1, RATE)], { kind: 'instrument', notes: [57] })
  saveSet('song-hits', [hit(0), hit(1)])
  const band = playing('lead', 'song-hum')
  band.trackState.sound.sampleMode = 'keys'
  band.selectTrack(0)
  band.setSound(band.sounds().find((sound) => sound.name === 'Set: song-hits')!)
  const directory = temporaryFolder('tband-set-song-')
  const file = path.join(directory, 'song.json')
  fs.writeFileSync(file, serializeSong(band.song))

  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    tracks: Array<{ sound: Sound }>
  }
  t.is(saved.tracks[3]!.sound.sampleSet, 'song-hum')
  t.is(saved.tracks[3]!.sound.sampleMode, 'keys')
  t.is(saved.tracks[0]!.sound.sampleSet, 'song-hits')

  const again = new Band(RATE)
  again.load(file)
  t.is(again.message, `Loaded ${band.song.name}`)
  t.is(again.song.tracks[3]!.sound.sampleSet, 'song-hum')
  t.is(again.song.tracks[3]!.sound.sampleMode, 'keys')
  t.is(again.song.tracks[0]!.sound.drumKit, 'Set: song-hits')
  again.selectTrack(3)
  again.trackState.octave = 0
  again.trackState.sound.sampleMode = 'pitched'
  again.keyDown('z')
  t.true(render(again, 0.1) > 0.02)
  again.keyUp('z')
  fs.rmSync(directory, { recursive: true })
})

test('a song whose set is gone keeps its sound, plays the synth and says so', (t) => {
  const song = recordedOn(1, [45])
  const bass = setSound(
    { name: 'never-cut', kind: 'instrument', slices: 1 },
    'bass'
  )
  bass.volume = 0.33
  bass.effects.reverbSend = 0.7
  song.tracks[1]!.sound = bass
  song.tracks[0]!.sound = setSound(
    { name: 'never-cut-hits', kind: 'hits', slices: 1 },
    'drums'
  )
  const directory = temporaryFolder('tband-set-song-')
  const file = path.join(directory, 'song.json')
  fs.writeFileSync(file, serializeSong(song))
  const band = new Band(RATE)
  band.load(file)
  const kept = band.song.tracks[1]!.sound
  t.is(kept.name, 'Set: never-cut')
  t.is(kept.sampleSet, 'never-cut')
  t.is(kept.volume, 0.33)
  t.is(kept.effects.reverbSend, 0.7)
  t.is(band.song.tracks[0]!.sound.sampleSet, 'never-cut-hits')
  t.is(
    band.message,
    `Loaded ${song.name}; can't find the slice set never-cut-hits, so drums plays Circuit until it's back; can't find the slice set never-cut, so bass plays its synth until it's back`
  )
  // Until the set is back, the bass plays its synth.
  band.selectTrack(1)
  band.keyDown('z')
  t.true(render(band, 0.1) > 0.02)
  band.keyUp('z')

  // Saved again, as autosave and quitting do, the song still names its set.
  fs.writeFileSync(file, serializeSong(band.song))
  const again = new Band(RATE)
  again.load(file)
  const reloaded = again.song.tracks[1]!.sound
  t.is(reloaded.sampleSet, 'never-cut')
  t.is(reloaded.volume, 0.33)
  t.is(reloaded.effects.reverbSend, 0.7)
  t.is(again.song.tracks[0]!.sound.drumKit, 'Set: never-cut-hits')
  fs.rmSync(directory, { recursive: true })
})

test('a set that went away after it was listed is not picked', (t) => {
  const folder = saveSet('gone-hum', [sine(220, 0.3, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const band = new Band(RATE)
  band.selectTrack(3)
  const sound = band.sounds().find((each) => each.name === 'Set: gone-hum')!
  fs.rmSync(folder, { recursive: true })
  const before = band.trackState.sound.name
  band.setSound(sound)
  t.is(band.trackState.sound.name, before)
  t.is(
    band.message,
    "Lead can't play Set: gone-hum: can't find the slice set gone-hum"
  )
})

test('a set cut again under the same name plays as it is now', (t) => {
  saveSet('recut', [hit(0)])
  const band = playing('drums', 'recut')
  t.is(drumSounds('Set: recut', 'kick', TWEAK).length, hit(0).length)
  const longer = sine(500, 0.2, RATE)
  saveSet('recut', [longer])
  band.setSound(band.sounds().find((sound) => sound.name === 'Set: recut')!)
  t.is(drumSounds('Set: recut', 'kick', TWEAK).length, longer.length)
  band.keyDown('z')
  advance(band, 0.01)
  band.keyUp('z')

  saveSet('recut-hum', [sine(220, 0.5, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const lead = playing('lead', 'recut-hum')
  t.is(noteSamples(lead.trackState.sound, 57, RATE)!.length, RATE / 2)
  saveSet('recut-hum', [sine(220, 0.25, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  t.true(loadSet(lead.trackState.sound, RATE).loaded)
  t.is(noteSamples(lead.trackState.sound, 57, RATE)!.length, RATE / 4)
})

test('a set no track plays any more is let go', (t) => {
  saveSet('free-a', [sine(220, 0.3, RATE)], { kind: 'instrument', notes: [57] })
  saveSet('free-b', [sine(330, 0.3, RATE)], { kind: 'instrument', notes: [57] })
  const band = playing('lead', 'free-a')
  const first = band.trackState.sound
  t.truthy(noteSamples(first, 57, RATE))
  band.setSound(band.sounds().find((sound) => sound.name === 'Set: free-b')!)
  t.is(noteSamples(first, 57, RATE), undefined)
  t.truthy(noteSamples(band.trackState.sound, 57, RATE))

  saveSet('free-hits-a', [sine(900, 0.2, RATE)])
  saveSet('free-hits-b', [hit(0)])
  band.selectTrack(0)
  const sets = band.sounds()
  band.setSound(sets.find((sound) => sound.name === 'Set: free-hits-a')!)
  t.is(drumSounds('Set: free-hits-a', 'kick', TWEAK).length, 0.2 * RATE)
  band.setSound(sets.find((sound) => sound.name === 'Set: free-hits-b')!)
  // Its kit is gone: the name plays the first built-in kit, like any other.
  t.deepEqual(
    drumSounds('Set: free-hits-a', 'kick', TWEAK),
    drumSounds('Circuit', 'kick', TWEAK)
  )
  t.is(drumSounds('Set: free-hits-b', 'kick', TWEAK).length, hit(0).length)
  // The lead's set is still played, so it stays.
  t.truthy(noteSamples(band.song.tracks[3]!.sound, 57, RATE))
})

test('a set picked again is read again only when it was cut again', (t) => {
  const folder = saveSet('reuse-hum', [sine(220, 0.5, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const sound = setSound(
    { name: 'reuse-hum', kind: 'instrument', slices: 1 },
    'lead'
  )
  t.true(loadSet(sound, RATE).loaded)
  const first = noteSamples(sound, 57, RATE)
  t.truthy(first)
  t.true(loadSet(sound, RATE).loaded)
  t.is(noteSamples(sound, 57, RATE), first)
  // A newer slices.json, as tSampler writes when the set is cut again.
  const later = Date.now() / 1000 + 5
  fs.utimesSync(path.join(folder, 'slices.json'), later, later)
  t.true(loadSet(sound, RATE).loaded)
  const again = noteSamples(sound, 57, RATE)
  t.truthy(again)
  t.not(again, first)

  saveSet('reuse-hits', [hit(0)])
  const kit = setSound({ name: 'reuse-hits', kind: 'hits', slices: 1 }, 'drums')
  t.true(loadSet(kit, RATE).loaded)
  const kick = drumSounds('Set: reuse-hits', 'kick', TWEAK)
  t.true(loadSet(kit, RATE).loaded)
  t.is(drumSounds('Set: reuse-hits', 'kick', TWEAK), kick)
})

test('a set name from a file that would reach outside the slices folder is refused', (t) => {
  const base = LIBRARY.lead[0]!
  const kept = sanitizeSound(
    { ...cloneSound(base), sampleSet: 'hum', sampleMode: 'sideways' },
    base
  )
  t.is(kept.sampleSet, 'hum')
  t.is(kept.sampleMode, 'pitched')
  const refused = sanitizeSound(
    { ...cloneSound(base), sampleSet: '../../etc', sampleMode: 'keys' },
    base
  )
  t.is(refused.sampleSet, undefined)
  t.is(refused.sampleMode, undefined)
  const drums = sanitizeSound(
    { ...cloneSound(LIBRARY.drums[0]!), sampleSet: 'loop', sampleMode: 'keys' },
    LIBRARY.drums[0]!
  )
  t.is(drums.sampleSet, 'loop')
  t.is(drums.sampleMode, undefined)
})

test('a bounce plays the sets the song plays', (t) => {
  saveSet('bounce-hum', [sine(220, 1, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const song = recordedOn(3, [57])
  const synth = bounceSong(song, RATE, 1)
  song.tracks[3]!.sound = setSound(
    { name: 'bounce-hum', kind: 'instrument', slices: 1 },
    'lead'
  )
  t.deepEqual(loadSongSets(song.tracks, RATE), [])
  const sampled = bounceSong(song, RATE, 1)
  t.true(peakOf(sampled) > 0.02)
  t.notDeepEqual(sampled, synth)
  // Nothing loaded at another rate: the track plays its synth there.
  t.true(peakOf(bounceSong(song, 22_050, 1)) > 0.02)
})

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '../cli.js')

test('tband export plays a song’s set, and says when it’s gone', (t) => {
  saveSet('export-hum', [sine(220, 1, RATE)], {
    kind: 'instrument',
    notes: [57],
  })
  const directory = temporaryFolder('tband-set-export-')
  const run = (song: Song) => {
    const file = path.join(directory, 'song.json')
    fs.writeFileSync(file, serializeSong(song))
    const out = path.join(directory, 'out.wav')
    const result = spawnSync(
      process.execPath,
      [cli, 'export', out, '--song', file, '--passes', '1'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          XDG_CONFIG_HOME: '/nonexistent-tband-test',
          TSOUNDKIT_SLICES_DIR: slices,
        },
      }
    )
    t.is(result.status, 0, result.stderr)
    return { result, audio: decodeWav(fs.readFileSync(out)).data }
  }

  const song = recordedOn(3, [57])
  song.tracks[3]!.sound = setSound(
    { name: 'export-hum', kind: 'instrument', slices: 1 },
    'lead'
  )
  const sampled = run(song)
  t.is(sampled.result.stderr, '')
  t.true(peakOf(sampled.audio) > 0.02)

  song.tracks[3]!.sound = setSound(
    { name: 'export-gone', kind: 'instrument', slices: 1 },
    'lead'
  )
  const gone = run(song)
  t.regex(
    gone.result.stderr,
    /Can't find the slice set export-gone, so lead plays its synth until it's back/v
  )
  t.true(peakOf(gone.audio) > 0.02)
  fs.rmSync(directory, { recursive: true })
})

test('tband kits lists the sets', (t) => {
  saveSet('kits-hits', [hit(0), hit(1), hit(2)])
  const result = spawnSync(process.execPath, [cli, 'kits'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      XDG_CONFIG_HOME: '/nonexistent-tband-test',
      TSOUNDKIT_SLICES_DIR: slices,
    },
  })
  t.is(result.status, 0, result.stderr)
  t.regex(result.stdout, /Set: kits-hits\s+hits, 3 slices\n/v)
})
