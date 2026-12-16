import { isSetName } from '@gfargo/tsoundkit/sample-sets'
import { PADS } from '../drums/pads.js'
import {
  cloneSound,
  MATRIX_SLOTS,
  SAMPLE_MODES,
  type ModulationSlot,
  type SampleMode,
  type Sound,
} from '../engine/patch.js'
import { everyParameter } from '../ui/parameters.js'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
`saved` shaped like `base`: each field of `base` takes the saved value when
it's the same type (a finite number for a number), and keeps its own
otherwise. Fields `base` doesn't have are left out.
*/
const shapedLike = <T>(base: T, saved: unknown): T => {
  if (isObject(base)) {
    if (!isObject(saved)) {
      return structuredClone(base)
    }

    const shaped: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(base)) {
      shaped[key] = shapedLike(value, saved[key])
    }

    return shaped as T
  }

  if (typeof base === 'number') {
    return (isNumber(saved) ? saved : base) as T
  }

  return (
    typeof saved === typeof base && !Array.isArray(saved) ? saved : base
  ) as T
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/**
A slice set is kept by its folder name, and played the way it was.
*/
const keepSampleSet = (sound: Sound, saved: Record<string, unknown>): void => {
  if (!isSetName(saved['sampleSet'])) {
    return
  }

  sound.sampleSet = saved['sampleSet']
  if (sound.kind === 'drums') {
    return
  }

  const mode = saved['sampleMode']
  sound.sampleMode = SAMPLE_MODES.includes(mode as SampleMode)
    ? (mode as SampleMode)
    : 'pitched'
}

/**
A sound read from a song or kit file, made safe to play: every setting it
has that tBand can use is kept, in range, and the rest come from `base`, the
library sound it's based on. A value of the wrong type, or a number that
isn't one, can't silence the track or stop the app.
*/
export const sanitizeSound = (saved: unknown, base: Sound): Sound => {
  const sound = cloneSound(base)
  if (!isObject(saved)) {
    return sound
  }

  const { lfo1, lfo2, effects } = saved
  Object.assign(sound, {
    name: typeof saved['name'] === 'string' ? saved['name'] : base.name,
    description:
      typeof saved['description'] === 'string'
        ? saved['description']
        : base.description,
    volume: isNumber(saved['volume']) ? saved['volume'] : base.volume,
    lfo1: isObject(lfo1)
      ? { ...shapedLike(base.lfo1, lfo1), sync: lfo1['sync'] }
      : sound.lfo1,
    lfo2: isObject(lfo2)
      ? { ...shapedLike(base.lfo2, lfo2), sync: lfo2['sync'] }
      : sound.lfo2,
    effects: shapedLike(base.effects, effects),
  })
  // A saved LFO without a sync runs free; the parameters check the rest.
  for (const lfo of [sound.lfo1, sound.lfo2]) {
    if (typeof lfo.sync !== 'string') {
      lfo.sync = undefined
    }
  }

  if (isNumber(saved['trim'])) {
    sound.trim = clamp(saved['trim'], 0, 4)
  }

  if (isNumber(saved['strum'])) {
    sound.strum = clamp(saved['strum'], 0, 1)
  }

  if (saved['user'] === true) {
    sound.user = true
  }

  if (Array.isArray(saved['matrix'])) {
    sound.matrix = saved['matrix']
      .filter((slot) => isObject(slot))
      .slice(0, MATRIX_SLOTS)
      .map((slot) =>
        shapedLike<ModulationSlot>(
          { source: 'lfo1', destination: 'cutoff', amount: 0 },
          slot
        )
      )
  }

  if (base.synth) {
    sound.synth = shapedLike(base.synth, saved['synth'])
  }

  keepSampleSet(sound, saved)

  if (base.kind === 'drums') {
    if (typeof saved['drumKit'] === 'string') {
      sound.drumKit = saved['drumKit']
    }

    if (typeof saved['samples'] === 'string') {
      sound.samples = saved['samples']
    }

    const { pads } = saved
    if (isObject(pads)) {
      sound.pads = Object.fromEntries(
        PADS.filter(({ id }) => isObject(pads[id])).map(({ id }) => [
          id,
          shapedLike({ tune: 0, decay: 1, level: 1, pan: 0 }, pads[id]),
        ])
      )
    }
  }

  for (const parameter of everyParameter(base.kind)) {
    parameter.clean(sound, base)
  }

  return sound
}
