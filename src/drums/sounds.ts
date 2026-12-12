import fs from 'node:fs'
import path from 'node:path'
import { fadeEdges, noise } from '@gfargo/tsoundkit/dsp'
import { decodeWav, resample } from '@gfargo/tsoundkit/wav'
import { KITS, type Kit } from './kits.js'
import { PADS, type PadId } from './pads.js'
import { SYNTH_RATE, synthesize } from './synth.js'

export type SoundSet = {
  name: string
  sounds: Record<PadId, Float32Array>
}

export type PadSettings = {
  /**
  0 to 1.5, on top of the pad's own mix level.
  */
  level: number
  /**
  -1 (left) to 1 (right).
  */
  pan: number
  /**
  Semitones, -12 to 12.
  */
  tune: number
  /**
  How much of the sound's tail to keep, 0.1 to 1.
  */
  decay: number
  mute: boolean
}

export const defaultPadSettings = (id: PadId): PadSettings => {
  const pad = PADS.find((candidate) => candidate.id === id)!
  return { level: 1, pan: pad.pan, tune: 0, decay: 1, mute: false }
}

const kitCache = new Map<string, SoundSet>()

/**
Synthesize every pad of a kit (cached, since it takes a moment).
*/
export const kitSounds = (kit: Kit): SoundSet => {
  const cached = kitCache.get(kit.name)
  if (cached) {
    return cached
  }

  const sounds = Object.fromEntries(
    PADS.map((pad, index) => [
      pad.id,
      synthesize(kit.voices[pad.id], kit.character, index + 1),
    ])
  ) as Record<PadId, Float32Array>

  const set = { name: kit.name, sounds }
  kitCache.set(kit.name, set)
  return set
}

export const cachedKitSounds = (name: string): SoundSet | undefined =>
  kitCache.get(name)

/**
Keep sounds synthesized elsewhere (a worker thread).
*/
export const storeKitSounds = (set: SoundSet): SoundSet => {
  const existing = kitCache.get(set.name)
  if (existing) {
    return existing
  }

  kitCache.set(set.name, set)
  return set
}

const canonical = (name: string) =>
  name.toLowerCase().replaceAll(/[^\da-z]/gv, '')

export type LoadedSamples = {
  set: SoundSet
  /**
  Pads that got a sample; the rest use the fallback kit.
  */
  found: PadId[]
  problems: string[]
}

/**
Use the user's own WAV files: `kick.wav`, `snare.wav`, `hat.wav` and so on
(see each pad's aliases). Pads without a file keep the fallback kit's sound.
*/
export const loadSampleDirectory = (
  directory: string,
  fallback: Kit = KITS[0]!
): LoadedSamples => {
  const problems: string[] = []
  const sounds = { ...kitSounds(fallback).sounds }
  const found: PadId[] = []
  let files: string[] = []
  try {
    files = fs
      .readdirSync(directory)
      .filter((file) => file.toLowerCase().endsWith('.wav'))
  } catch (error) {
    problems.push(`Can't read ${directory}: ${(error as Error).message}`)
  }

  const byName = new Map(
    files.map((file) => [canonical(path.parse(file).name), file])
  )
  for (const pad of PADS) {
    const file = pad.aliases
      .map((alias) => byName.get(alias))
      .find((match) => match !== undefined)
    if (file === undefined) {
      continue
    }

    try {
      const wav = decodeWav(fs.readFileSync(path.join(directory, file)))
      sounds[pad.id] = fadeEdges(
        resample(wav.data, wav.sampleRate, SYNTH_RATE),
        SYNTH_RATE,
        0.0005,
        0.005
      )
      found.push(pad.id)
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}`)
    }
  }

  return {
    set: { name: `Samples (${path.basename(directory)})`, sounds },
    found,
    problems,
  }
}

/**
Apply a pad's tune and decay to its sound. Tuning resamples, like a sampler
does, so it works the same on synthesized sounds and on the user's samples.
*/
export const shapeSound = (
  sound: Float32Array,
  settings: Pick<PadSettings, 'tune' | 'decay'>
): Float32Array => {
  let shaped =
    settings.tune === 0
      ? sound
      : resample(sound, SYNTH_RATE * 2 ** (settings.tune / 12), SYNTH_RATE)
  const decay = Math.max(0.05, Math.min(1, settings.decay))
  if (decay < 1) {
    const length = Math.max(64, Math.round(shaped.length * decay))
    const cut = shaped.slice(0, length)
    // Fade the last 40% out smoothly instead of chopping the tail.
    const fadeStart = Math.floor(length * 0.6)
    for (let index = fadeStart; index < length; index++) {
      const progress = (index - fadeStart) / (length - fadeStart)
      cut[index]! *= Math.cos((progress * Math.PI) / 2) ** 2
    }

    shaped = cut
  } else if (shaped === sound) {
    shaped = Float32Array.from(sound)
  }

  return shaped
}

/**
Two short clicks for the metronome: high for the bar, low for the beats.
*/
export const metronomeSounds = (): {
  high: Float32Array
  low: Float32Array
} => {
  const click = (frequency: number) => {
    const length = Math.round(SYNTH_RATE * 0.03)
    const out = new Float32Array(length)
    const random = noise(7)
    for (let index = 0; index < length; index++) {
      const t = index / SYNTH_RATE
      out[index] =
        Math.exp(-t / 0.006) *
        (0.8 * Math.sin(2 * Math.PI * frequency * t) + 0.1 * random())
    }

    return fadeEdges(out, SYNTH_RATE, 0.0005, 0.003)
  }

  return { high: click(2000), low: click(1400) }
}
