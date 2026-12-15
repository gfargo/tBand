import { KITS, findKit } from '../drums/kits.js'
import type { PadId } from '../drums/pads.js'
import {
  kitSounds,
  loadSampleDirectory,
  shapeSound,
  type SoundSet,
} from '../drums/sounds.js'
import type { DrumPadTweak } from '../engine/patch.js'
import type { DrumSounds } from '../engine/track.js'

/**
Drum kits made from the user's own samples, by name. A kit made from a
recording on the Convert screen lands here too.
*/
const sampleSets = new Map<string, SoundSet>()

/**
Pad sounds tuned or shortened, by kit, pad and tweak.
*/
const shaped = new Map<string, Float32Array>()

export const addSampleSet = (set: SoundSet): void => {
  sampleSets.set(set.name.toLowerCase(), set)
  // A kit loaded again, such as a slice set cut again, has new sounds.
  shaped.clear()
}

/**
Drop a kit no track plays any more, such as one made from a slice set.
*/
export const removeSampleSet = (name: string): void => {
  if (sampleSets.delete(name.toLowerCase())) {
    shaped.clear()
  }
}

/**
Load a folder of WAVs (kick.wav, snare.wav, …) as a drum kit.
*/
export const loadDrumFolder = (
  directory: string,
  name?: string
): { name: string; found: PadId[]; problems: string[] } => {
  const loaded = loadSampleDirectory(directory)
  const set = { ...loaded.set, name: name ?? loaded.set.name }
  addSampleSet(set)
  return { name: set.name, found: loaded.found, problems: loaded.problems }
}

const setFor = (kit: string): SoundSet =>
  sampleSets.get(kit.toLowerCase()) ?? kitSounds(findKit(kit) ?? KITS[0]!)

/**
The engine's drum sound source: synthesized kits and sample kits, tuned and
shortened per pad, cached.
*/
export const drumSounds: DrumSounds = (
  kit: string,
  pad: PadId,
  tweak: DrumPadTweak
) => {
  const base = setFor(kit).sounds[pad]
  if (tweak.tune === 0 && tweak.decay >= 1) {
    return base
  }

  const key = `${kit}|${pad}|${tweak.tune}|${tweak.decay}`
  let sound = shaped.get(key)
  if (!sound) {
    sound = shapeSound(base, tweak)
    if (shaped.size > 256) {
      shaped.clear()
    }

    shaped.set(key, sound)
  }

  return sound
}
