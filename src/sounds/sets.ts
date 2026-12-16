import fs from 'node:fs'
import path from 'node:path'
import {
  instrumentFromSet,
  type SampledInstrument,
} from '@gfargo/tsoundkit/instrument'
import {
  isSliceSet,
  listSliceSets,
  loadSliceSet,
  SLICES_FILE,
  slicesDirectory,
  type LoadedSliceSet,
  type SliceSetEntry,
} from '@gfargo/tsoundkit/slices'
import { KITS } from '../drums/kits.js'
import { PADS } from '../drums/pads.js'
import { kitSounds } from '../drums/sounds.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import type { NoteSamples } from '../engine/track.js'
import { addSampleSet, removeSampleSet } from './drums.js'
import { LIBRARY } from './library.js'

/**
Slice sets are the sounds cut in tSampler (or any app that uses tSoundKit's
slices), kept in one folder the apps share. A drums track plays a set's
slices on its pads, and bass, chords and lead play a set as an instrument,
pitched to each note.
*/

/**
How a set shows in the sound list: "Set: drum-loop".
*/
export const setSoundName = (set: string): string => `Set: ${set}`

/**
Whether `name` can be a set's folder name. A song or kit file names its set
by folder, so a name that would reach outside the slices folder is refused.
*/
export const isSetName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.trim() !== '' &&
  name !== '.' &&
  name !== '..' &&
  !/[\0\/\\]/v.test(name)

/**
The sets a track can play, newest first: on drums, sets of hits; on bass,
chords and lead, instrument sets first, then sets of hits, which play
pitched too.
*/
export const setsFor = (kind: TrackKind): SliceSetEntry[] => {
  const sets = listSliceSets(slicesDirectory())
  if (kind === 'drums') {
    return sets.filter((set) => set.kind === 'hits')
  }

  return [
    ...sets.filter((set) => set.kind === 'instrument'),
    ...sets.filter((set) => set.kind !== 'instrument'),
  ]
}

const describe = ({
  name,
  kind,
  slices,
}: Pick<SliceSetEntry, 'name' | 'kind' | 'slices'>) =>
  `Your slice set ${name}: ${slices} ${kind === 'instrument' ? 'note' : 'hit'}${slices === 1 ? '' : 's'}`

/**
A sound that plays a set on a track of `kind`. It starts from the track's
first built-in sound, so its effects and, on drums, the pads with no slice
come from there.
*/
export const setSound = (
  set: Pick<SliceSetEntry, 'name' | 'kind' | 'slices'>,
  kind: TrackKind
): Sound => {
  const sound: Sound = {
    ...cloneSound(LIBRARY[kind][0]!),
    name: setSoundName(set.name),
    description: describe(set),
    sampleSet: set.name,
  }
  if (kind === 'drums') {
    sound.drumKit = sound.name
    sound.pads = {}
    return sound
  }

  // A recording is as loud as it was made: no level match for a synth.
  sound.trim = 1
  sound.sampleMode = 'pitched'
  return sound
}

/**
The sound list's entries for the sets a track can play.
*/
export const setSoundsFor = (kind: TrackKind): Sound[] =>
  setsFor(kind).map((set) => setSound(set, kind))

type LoadedSet = {
  /**
  The set's folder name, as sounds name it.
  */
  name: string
  set: LoadedSliceSet
  /**
  Its slices.json as it was when read, to tell a set cut again.
  */
  stamp: string
  /**
  An instrument for each way of playing it, made when first played.
  */
  instruments: Map<string, SampledInstrument>
}

/**
Sets loaded, by name and sample rate.
*/
const loaded = new Map<string, LoadedSet>()

const loadedKey = (name: string, sampleRate: number) =>
  `${name}\u0000${sampleRate}`

/**
Drum kits made from sets, by kit name: the set each was made from.
*/
const kitsFromSets = new Map<string, string>()

/**
A set as its folder holds it now. One already loaded whose slices.json
hasn't changed since is kept, so picking it again doesn't read and resample
every slice again.
*/
const readSet = (
  name: string,
  folder: string,
  sampleRate: number
): LoadedSet => {
  const stats = fs.statSync(path.join(folder, SLICES_FILE))
  const stamp = `${stats.ino}:${stats.mtimeMs}:${stats.size}`
  const kept = loaded.get(loadedKey(name, sampleRate))
  if (kept?.stamp === stamp) {
    return kept
  }

  return {
    name,
    set: loadSliceSet(folder, sampleRate),
    stamp,
    instruments: new Map(),
  }
}

export type SetLoad = {
  /**
  Whether the set plays. When it doesn't, `problems` says why.
  */
  loaded: boolean
  /**
  Slices left out, or why the set can't be played.
  */
  problems: string[]
}

/**
Read the set a sound plays from the slices folder, so the engine can play
it at `sampleRate`: on drums, as the kit `sound.drumKit` (each slice on a
pad, in pad order, and the first built-in kit on pads with none); on the
other tracks, as an instrument. A set cut again under the same name is
read again.
*/
export const loadSet = (sound: Sound, sampleRate: number): SetLoad => {
  const name = sound.sampleSet
  if (!isSetName(name)) {
    return { loaded: false, problems: ["it doesn't name a slice set"] }
  }

  const folder = path.join(slicesDirectory(), name)
  if (!isSliceSet(folder)) {
    return {
      loaded: false,
      problems: [`can't find the slice set ${name}`],
    }
  }

  const drums = sound.kind === 'drums'
  // Drum sounds are made at the drum synth's rate, like every kit.
  const rate = drums ? SYNTH_RATE : sampleRate
  let entry: LoadedSet
  try {
    entry = readSet(name, folder, rate)
  } catch (error) {
    return {
      loaded: false,
      problems: [
        `can't read the slice set ${name}: ${(error as Error).message}`,
      ],
    }
  }

  const { set } = entry
  const problems = set.problems.map((problem) => `${name}: ${problem}`)
  if (set.slices.length === 0) {
    return {
      loaded: false,
      problems: [`the slice set ${name} has no slice that plays`, ...problems],
    }
  }

  loaded.set(loadedKey(name, rate), entry)

  if (drums) {
    const sounds = { ...kitSounds(KITS[0]!).sounds }
    for (const slice of set.slices) {
      // A slice that couldn't be read leaves its own pad, not the next one,
      // on the built-in sound.
      const pad = PADS[Number(slice.name) - 1]
      if (pad !== undefined) {
        sounds[pad.id] = slice.sound
      }
    }

    // Named for the set, whatever a file says, so a set can't take the
    // place of a built-in or saved kit.
    sound.drumKit = setSoundName(name)
    addSampleSet({ name: sound.drumKit, sounds })
    kitsFromSets.set(sound.drumKit, name)
  }

  return { loaded: true, problems }
}

/**
Let go of the sets none of `sounds` plays, such as the ones passed over
with , and ., so their audio doesn't stay in memory.
*/
export const freeUnusedSets = (sounds: Iterable<Sound>): void => {
  const used = new Set<string>()
  for (const sound of sounds) {
    if (sound.sampleSet !== undefined) {
      used.add(sound.sampleSet)
    }
  }

  for (const [key, entry] of loaded) {
    if (used.has(entry.name)) {
      continue
    }

    loaded.delete(key)
  }

  for (const [kit, set] of kitsFromSets) {
    if (used.has(set)) {
      continue
    }

    removeSampleSet(kit)
    kitsFromSets.delete(kit)
  }
}

/**
The instrument a sound's set plays as, made the first time it's asked for.
*/
const instrumentFor = (
  sound: Sound,
  sampleRate: number
): SampledInstrument | undefined => {
  if (sound.sampleSet === undefined) {
    return undefined
  }

  const entry = loaded.get(loadedKey(sound.sampleSet, sampleRate))
  if (entry === undefined) {
    return undefined
  }

  const mode = sound.sampleMode ?? 'pitched'
  let instrument = entry.instruments.get(mode)
  if (instrument === undefined) {
    instrument = instrumentFromSet(entry.set, { sampleRate, mode })
    entry.instruments.set(mode, instrument)
  }

  return instrument
}

/**
The engine's source of slice-set notes: the set the sound names, played as
the sound's mode says, pitched and kept by tSoundKit's SampledInstrument.
`held` gives a note with its loop, where its slice has one.
*/
export const noteSamples: NoteSamples = Object.assign(
  (sound: Sound, note: number, sampleRate: number) =>
    instrumentFor(sound, sampleRate)?.soundFor(note),
  {
    held: (sound: Sound, note: number, sampleRate: number) =>
      instrumentFor(sound, sampleRate)?.noteFor(note),
    loaded: (sound: Sound, sampleRate: number) =>
      sound.sampleSet !== undefined &&
      loaded.has(loadedKey(sound.sampleSet, sampleRate)),
  }
)

/**
The longest a set's preview plays, and the fade that ends a longer one, in
seconds.
*/
const PREVIEW_MOST = 2
const PREVIEW_FADE = 0.15

/**
A taste of the set a sound plays, for hearing a set as , and . land on
it: its first slice as it was cut (on an instrument set, at its own note,
not pitched), at most two seconds, with a short fade when it's cut short.
It comes from the sets already loaded, so it never reads the folder, and is
undefined when the set isn't loaded.
*/
export const setPreview = (
  sound: Sound,
  sampleRate: number
): Float32Array | undefined => {
  if (sound.sampleSet === undefined) {
    return undefined
  }

  const rate = sound.kind === 'drums' ? SYNTH_RATE : sampleRate
  const first = loaded.get(loadedKey(sound.sampleSet, rate))?.set.slices[0]
  if (first === undefined || first.sound.length === 0) {
    return undefined
  }

  const most = Math.round(PREVIEW_MOST * rate)
  if (first.sound.length <= most) {
    return first.sound
  }

  const preview = first.sound.slice(0, most)
  const fade = Math.round(PREVIEW_FADE * rate)
  for (let index = 0; index < fade; index++) {
    preview[most - 1 - index]! *= index / fade
  }

  return preview
}

/**
Load the sets a song's tracks play. A track whose set is gone, or has no
slice that plays, keeps its sound, so the song still names the set when it
is saved, and plays its synth (on drums, the first built-in kit) until the
set is back. The returned messages say so, with any slices left out.
*/
export const loadSongSets = (
  tracks: ReadonlyArray<{ sound: Sound }>,
  sampleRate: number
): string[] => {
  const messages: string[] = []
  for (const track of tracks) {
    if (track.sound.sampleSet === undefined) {
      continue
    }

    const result = loadSet(track.sound, sampleRate)
    if (result.loaded) {
      messages.push(...result.problems)
      continue
    }

    const { kind } = track.sound
    messages.push(
      `${result.problems[0] ?? "can't play its slice set"}, so ${kind} plays ${kind === 'drums' ? KITS[0]!.name : 'its synth'} until it's back`
    )
  }

  return messages
}
