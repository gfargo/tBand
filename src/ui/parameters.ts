import { PADS, type PadId } from '../drums/pads.js'
import {
  FILTER_MODES,
  LFO_WAVES,
  MOD_DESTINATIONS,
  MOD_SOURCES,
  SAMPLE_MODES,
  SYNC_DIVISIONS,
  WAVES,
  type DrumPadTweak,
  type Envelope,
  type Lfo,
  type ModulationSlot,
  type Oscillator,
  type Sound,
  type SynthPatch,
} from '../engine/patch.js'

/**
One setting on the Sound screen. Numbers step with ← →; choices cycle.
*/
export type Parameter = {
  id: string
  group: string
  label: string
  get: (sound: Sound) => number | string | boolean
  /**
  Change by one step in `direction` (Shift makes `big` true).
  */
  change: (sound: Sound, direction: 1 | -1, big: boolean) => void
  format: (sound: Sound) => string
  /**
  Set `sound` to the value this setting has in `from`.
  */
  copy: (sound: Sound, from: Sound) => void
  /**
  Put a value that can't be used (the wrong type, not a number, or not one
  of the choices) back to the one in `from`, and keep a number in range.
  */
  clean: (sound: Sound, from: Sound) => void
  /**
  0-1 for drawing a bar, when it's a number.
  */
  amount?: (sound: Sound) => number
}

type NumberSpec = {
  min: number
  max: number
  step: number
  /**
  Steps in ratios (cutoff, times) instead of adding.
  */
  log?: boolean
  unit?: string
  digits?: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const stepNumber = (
  value: number,
  spec: NumberSpec,
  direction: 1 | -1,
  big: boolean
): number => {
  const steps = big ? 5 : 1
  let next: number
  if (spec.log) {
    const ratio = (1 + spec.step) ** (direction * steps)
    next = Math.max(value, spec.min === 0 ? 0.0005 : spec.min) * ratio
  } else {
    next = value + direction * spec.step * steps
  }

  const digits = spec.digits ?? 3
  let rounded = Number(next.toFixed(digits))
  if (rounded === value) {
    // A small value times a ratio can round back to itself (1 ms stays
    // 1 ms): move by one unit of the last digit instead.
    rounded = Number((value + direction * 10 ** -digits).toFixed(digits))
  }

  return clamp(rounded, spec.min, spec.max)
}

const formatNumber = (value: number, spec: NumberSpec): string => {
  if (spec.unit === 'Hz') {
    return value >= 1000
      ? `${(value / 1000).toFixed(1)} kHz`
      : `${Math.round(value)} Hz`
  }

  if (spec.unit === 's') {
    return value < 1
      ? `${Math.round(value * 1000)} ms`
      : `${value.toFixed(2)} s`
  }

  if (spec.unit === '%') {
    return `${Math.round(value * 100)}%`
  }

  if (spec.unit === 'st') {
    return `${value > 0 ? '+' : ''}${value} st`
  }

  if (spec.unit === 'ct') {
    return `${value > 0 ? '+' : ''}${value} ct`
  }

  return value.toFixed(spec.digits ?? 2)
}

const amountOf = (value: number, spec: NumberSpec) =>
  spec.log
    ? Math.log(value / Math.max(spec.min, 0.0005)) /
      Math.log(spec.max / Math.max(spec.min, 0.0005))
    : (value - spec.min) / (spec.max - spec.min)

const numeric = (
  id: string,
  group: string,
  label: string,
  {
    read,
    write,
    spec,
  }: {
    read: (sound: Sound) => number
    write: (sound: Sound, value: number) => void
    spec: NumberSpec
  }
): Parameter => ({
  id,
  group,
  label,
  get: read,
  change(sound, direction, big) {
    write(sound, stepNumber(read(sound), spec, direction, big))
  },
  format: (sound) => formatNumber(read(sound), spec),
  copy(sound, from) {
    write(sound, read(from))
  },
  clean(sound, from) {
    const value: unknown = read(sound)
    const kept =
      typeof value === 'number' && Number.isFinite(value)
        ? clamp(value, spec.min, spec.max)
        : read(from)
    if (kept !== value) {
      write(sound, kept)
    }
  },
  amount: (sound) => clamp(amountOf(read(sound), spec), 0, 1),
})

const choice = <T extends string>(
  id: string,
  group: string,
  label: string,
  {
    options,
    read,
    write,
  }: {
    options: readonly T[]
    read: (sound: Sound) => T
    write: (sound: Sound, value: T) => void
  }
): Parameter => ({
  id,
  group,
  label,
  get: read,
  change(sound, direction) {
    const index = options.indexOf(read(sound))
    write(
      sound,
      options[(index + direction + options.length) % options.length]!
    )
  },
  format: (sound) => read(sound),
  copy(sound, from) {
    write(sound, read(from))
  },
  clean(sound, from) {
    if (!options.includes(read(sound))) {
      write(sound, read(from))
    }
  },
})

const toggle = (
  id: string,
  group: string,
  label: string,
  {
    read,
    write,
  }: {
    read: (sound: Sound) => boolean
    write: (sound: Sound, value: boolean) => void
  }
): Parameter => ({
  id,
  group,
  label,
  get: read,
  change(sound) {
    write(sound, !read(sound))
  },
  format: (sound) => (read(sound) ? 'on' : 'off'),
  copy(sound, from) {
    write(sound, read(from))
  },
  clean(sound, from) {
    if (typeof read(sound) !== 'boolean') {
      write(sound, read(from))
    }
  },
})

const synth = (sound: Sound): SynthPatch => sound.synth!

const LEVEL: NumberSpec = { min: 0, max: 1, step: 0.05, unit: '%' }
const TIME: NumberSpec = { min: 0, max: 8, step: 0.25, log: true, unit: 's' }
const CUTOFF: NumberSpec = {
  min: 30,
  max: 20_000,
  step: 0.12,
  log: true,
  unit: 'Hz',
}

const oscillatorParameters = (which: 'osc1' | 'osc2', label: string) => {
  const osc = (sound: Sound): Oscillator => synth(sound)[which]
  return [
    choice(`${which}.wave`, label, 'Wave', {
      options: WAVES,
      read: (s) => osc(s).wave,
      write(s, v) {
        osc(s).wave = v
      },
    }),
    numeric(`${which}.semitones`, label, 'Pitch', {
      read: (s) => osc(s).semitones,
      write(s, v) {
        osc(s).semitones = v
      },
      spec: { min: -24, max: 24, step: 1, unit: 'st', digits: 0 },
    }),
    numeric(`${which}.detune`, label, 'Detune', {
      read: (s) => osc(s).detune,
      write(s, v) {
        osc(s).detune = v
      },
      spec: { min: -50, max: 50, step: 1, unit: 'ct', digits: 0 },
    }),
    numeric(`${which}.level`, label, 'Level', {
      read: (s) => osc(s).level,
      write(s, v) {
        osc(s).level = v
      },
      spec: LEVEL,
    }),
  ]
}

const envelopeParameters = (
  which: 'ampEnv' | 'filterEnv' | 'modEnv',
  label: string
) => {
  const envelope = (sound: Sound): Envelope => synth(sound)[which]
  const time = (stage: 'attack' | 'decay' | 'release', name: string) =>
    numeric(`${which}.${stage}`, label, name, {
      read: (s) => envelope(s)[stage],
      write(s, v) {
        envelope(s)[stage] = v
      },
      spec: { ...TIME, min: 0.001 },
    })
  return [
    time('attack', 'Attack'),
    time('decay', 'Decay'),
    numeric(`${which}.sustain`, label, 'Sustain', {
      read: (s) => envelope(s).sustain,
      write(s, v) {
        envelope(s).sustain = v
      },
      spec: LEVEL,
    }),
    time('release', 'Release'),
  ]
}

const lfoParameters = (which: 'lfo1' | 'lfo2', label: string) => {
  const lfo = (sound: Sound): Lfo => sound[which]
  const rates = ['free', ...SYNC_DIVISIONS] as const
  return [
    choice(`${which}.wave`, label, 'Wave', {
      options: LFO_WAVES,
      read: (s) => lfo(s).wave,
      write(s, v) {
        lfo(s).wave = v
      },
    }),
    choice(`${which}.sync`, label, 'Sync', {
      options: rates,
      read: (s) => lfo(s).sync ?? 'free',
      write(s, v) {
        lfo(s).sync = v === 'free' ? undefined : v
      },
    }),
    numeric(`${which}.rate`, label, 'Rate', {
      read: (s) => lfo(s).rate,
      write(s, v) {
        lfo(s).rate = v
      },
      spec: { min: 0.05, max: 20, step: 0.15, log: true, digits: 2 },
    }),
  ]
}

const matrixParameters = (slot: number): Parameter[] => {
  const group = `Mod ${slot + 1}`
  const get = (sound: Sound): ModulationSlot =>
    sound.matrix[slot] ?? { source: 'lfo1', destination: 'cutoff', amount: 0 }
  const set = (sound: Sound, change: Partial<ModulationSlot>) => {
    while (sound.matrix.length <= slot) {
      sound.matrix.push({ source: 'lfo1', destination: 'cutoff', amount: 0 })
    }

    sound.matrix[slot] = { ...get(sound), ...change }
  }

  return [
    choice(`mod${slot}.source`, group, 'From', {
      options: MOD_SOURCES,
      read: (s) => get(s).source,
      write(s, v) {
        set(s, { source: v })
      },
    }),
    choice(`mod${slot}.destination`, group, 'To', {
      options: MOD_DESTINATIONS,
      read: (s) => get(s).destination,
      write(s, v) {
        set(s, { destination: v })
      },
    }),
    numeric(`mod${slot}.amount`, group, 'Amount', {
      read: (s) => get(s).amount,
      write(s, v) {
        set(s, { amount: v })
      },
      spec: { min: -1, max: 1, step: 0.02, digits: 2 },
    }),
  ]
}

const effectParameters = (): Parameter[] => {
  const group = 'Effects'
  const fx = (sound: Sound) => sound.effects
  return [
    numeric('fx.drive', group, 'Drive', {
      read: (s) => fx(s).drive,
      write(s, v) {
        fx(s).drive = v
      },
      spec: { min: 1, max: 8, step: 0.1, digits: 1 },
    }),
    choice('fx.filterMode', group, 'Filter', {
      options: FILTER_MODES,
      read: (s) => fx(s).filterMode,
      write(s, v) {
        fx(s).filterMode = v
      },
    }),
    numeric('fx.filterCutoff', group, 'Cutoff', {
      read: (s) => fx(s).filterCutoff,
      write(s, v) {
        fx(s).filterCutoff = v
      },
      spec: CUTOFF,
    }),
    numeric('fx.filterResonance', group, 'Resonance', {
      read: (s) => fx(s).filterResonance,
      write(s, v) {
        fx(s).filterResonance = v
      },
      spec: { ...LEVEL, max: 0.95 },
    }),
    numeric('fx.chorusMix', group, 'Chorus', {
      read: (s) => fx(s).chorusMix,
      write(s, v) {
        fx(s).chorusMix = v
      },
      spec: LEVEL,
    }),
    numeric('fx.chorusRate', group, 'Chorus rate', {
      read: (s) => fx(s).chorusRate,
      write(s, v) {
        fx(s).chorusRate = v
      },
      spec: { min: 0.05, max: 8, step: 0.15, log: true, digits: 2 },
    }),
    numeric('fx.delayMix', group, 'Delay', {
      read: (s) => fx(s).delayMix,
      write(s, v) {
        fx(s).delayMix = v
      },
      spec: LEVEL,
    }),
    choice('fx.delayTime', group, 'Delay time', {
      options: SYNC_DIVISIONS,
      read: (s) => fx(s).delayTime,
      write(s, v) {
        fx(s).delayTime = v
      },
    }),
    numeric('fx.delayFeedback', group, 'Feedback', {
      read: (s) => fx(s).delayFeedback,
      write(s, v) {
        fx(s).delayFeedback = v
      },
      spec: { ...LEVEL, max: 0.9 },
    }),
    toggle('fx.pingPong', group, 'Ping-pong', {
      read: (s) => fx(s).pingPong,
      write(s, v) {
        fx(s).pingPong = v
      },
    }),
    numeric('fx.reverbSend', group, 'Reverb', {
      read: (s) => fx(s).reverbSend,
      write(s, v) {
        fx(s).reverbSend = v
      },
      spec: LEVEL,
    }),
    numeric('volume', group, 'Volume', {
      read: (s) => s.volume,
      write(s, v) {
        s.volume = v
      },
      spec: LEVEL,
    }),
  ]
}

const synthParameters = (): Parameter[] => [
  ...oscillatorParameters('osc1', 'Osc 1'),
  ...oscillatorParameters('osc2', 'Osc 2'),
  numeric('fm', 'Osc 2', 'FM amount', {
    read: (s) => synth(s).fm,
    write(s, v) {
      synth(s).fm = v
    },
    spec: { min: 0, max: 4, step: 0.05, digits: 2 },
  }),
  numeric('pulseWidth', 'Osc 2', 'Pulse width', {
    read: (s) => synth(s).pulseWidth,
    write(s, v) {
      synth(s).pulseWidth = v
    },
    spec: { min: 0.05, max: 0.95, step: 0.025, unit: '%' },
  }),
  numeric('noise', 'Osc 2', 'Noise', {
    read: (s) => synth(s).noise,
    write(s, v) {
      synth(s).noise = v
    },
    spec: LEVEL,
  }),
  choice('filterMode', 'Filter', 'Mode', {
    options: FILTER_MODES,
    read: (s) => synth(s).filterMode,
    write(s, v) {
      synth(s).filterMode = v
    },
  }),
  numeric('cutoff', 'Filter', 'Cutoff', {
    read: (s) => synth(s).cutoff,
    write(s, v) {
      synth(s).cutoff = v
    },
    spec: CUTOFF,
  }),
  numeric('resonance', 'Filter', 'Resonance', {
    read: (s) => synth(s).resonance,
    write(s, v) {
      synth(s).resonance = v
    },
    spec: { ...LEVEL, max: 0.98 },
  }),
  numeric('filterEnvAmount', 'Filter', 'Env amount', {
    read: (s) => synth(s).filterEnvAmount,
    write(s, v) {
      synth(s).filterEnvAmount = v
    },
    spec: { min: -4, max: 6, step: 0.1, digits: 1 },
  }),
  numeric('keyTrack', 'Filter', 'Key track', {
    read: (s) => synth(s).keyTrack,
    write(s, v) {
      synth(s).keyTrack = v
    },
    spec: LEVEL,
  }),
  ...envelopeParameters('filterEnv', 'Filter env'),
  ...envelopeParameters('ampEnv', 'Amp env'),
  ...envelopeParameters('modEnv', 'Mod env'),
  toggle('mono', 'Voice', 'Mono', {
    read: (s) => synth(s).mono,
    write(s, v) {
      synth(s).mono = v
    },
  }),
  numeric('glide', 'Voice', 'Glide', {
    read: (s) => synth(s).glide,
    write(s, v) {
      synth(s).glide = v
    },
    spec: { min: 0, max: 1, step: 0.01, unit: 's' },
  }),
  numeric('unison', 'Voice', 'Unison', {
    read: (s) => synth(s).unison,
    write(s, v) {
      synth(s).unison = v
    },
    spec: { min: 0, max: 3, step: 1, digits: 0 },
  }),
  numeric('unisonDetune', 'Voice', 'Spread', {
    read: (s) => synth(s).unisonDetune,
    write(s, v) {
      synth(s).unisonDetune = v
    },
    spec: { min: 0, max: 50, step: 1, unit: 'ct', digits: 0 },
  }),
  numeric('velocity', 'Voice', 'Velocity', {
    read: (s) => synth(s).velocity,
    write(s, v) {
      synth(s).velocity = v
    },
    spec: LEVEL,
  }),
  ...lfoParameters('lfo1', 'LFO 1'),
  ...lfoParameters('lfo2', 'LFO 2'),
  ...Array.from({ length: 6 }, (_, slot) => matrixParameters(slot)).flat(),
]

const padParameters = (pad: PadId): Parameter[] => {
  const name = PADS.find((each) => each.id === pad)?.name ?? pad
  const group = `Pad: ${name}`
  const tweak = (sound: Sound): DrumPadTweak =>
    sound.pads?.[pad] ?? { tune: 0, decay: 1, level: 1, pan: 0 }
  const set = (sound: Sound, change: Partial<DrumPadTweak>) => {
    sound.pads = { ...sound.pads, [pad]: { ...tweak(sound), ...change } }
  }

  return [
    numeric(`pad.${pad}.tune`, group, 'Tune', {
      read: (s) => tweak(s).tune,
      write(s, v) {
        set(s, { tune: v })
      },
      spec: { min: -12, max: 12, step: 1, unit: 'st', digits: 0 },
    }),
    numeric(`pad.${pad}.decay`, group, 'Decay', {
      read: (s) => tweak(s).decay,
      write(s, v) {
        set(s, { decay: v })
      },
      spec: { min: 0.1, max: 1, step: 0.05, unit: '%' },
    }),
    numeric(`pad.${pad}.level`, group, 'Level', {
      read: (s) => tweak(s).level,
      write(s, v) {
        set(s, { level: v })
      },
      spec: { min: 0, max: 1.5, step: 0.05, unit: '%' },
    }),
    numeric(`pad.${pad}.pan`, group, 'Pan', {
      read: (s) => tweak(s).pan,
      write(s, v) {
        set(s, { pan: v })
      },
      spec: { min: -1, max: 1, step: 0.1, digits: 1 },
    }),
  ]
}

/**
How a slice set plays on bass, chords or lead: pitched or a slice a key,
and the synth's release, velocity and mono, which it plays by too.
*/
const sampleParameters = (): Parameter[] => {
  const synthParameter = (id: string, label: string): Parameter => ({
    ...synthParameters().find((parameter) => parameter.id === id)!,
    group: 'Sample',
    label,
  })
  return [
    choice('sampleMode', 'Sample', 'Play as', {
      options: SAMPLE_MODES,
      read: (s) => s.sampleMode ?? 'pitched',
      write(s, v) {
        s.sampleMode = v
      },
    }),
    synthParameter('ampEnv.release', 'Release'),
    synthParameter('velocity', 'Velocity'),
    synthParameter('mono', 'Mono'),
  ]
}

/**
Settings shown for a track's sound. Drum kits edit the last pad played, and
a slice set on bass, chords or lead has no synth to shape.
*/
export const parametersFor = (
  sound: Sound,
  pad: PadId = 'kick'
): Parameter[] => {
  if (sound.kind === 'drums') {
    return [
      ...padParameters(pad),
      ...lfoParameters('lfo1', 'LFO 1'),
      ...matrixParameters(0),
      ...matrixParameters(1),
      ...effectParameters(),
    ]
  }

  if (sound.sampleSet !== undefined) {
    return [
      ...sampleParameters(),
      ...lfoParameters('lfo1', 'LFO 1'),
      ...matrixParameters(0),
      ...matrixParameters(1),
      ...effectParameters(),
    ]
  }

  return [...synthParameters(), ...effectParameters()]
}

/**
Every setting a sound of this kind has, each pad and mod slot included, for
checking a sound read from a file.
*/
export const everyParameter = (kind: Sound['kind']): Parameter[] =>
  kind === 'drums'
    ? [
        ...PADS.flatMap((pad) => padParameters(pad.id)),
        ...lfoParameters('lfo1', 'LFO 1'),
        ...lfoParameters('lfo2', 'LFO 2'),
        ...Array.from({ length: 6 }, (_, slot) =>
          matrixParameters(slot)
        ).flat(),
        ...effectParameters(),
      ]
    : [...synthParameters(), ...effectParameters()]

/**
Where `{` `}` (or Page Up, Page Down) go from setting `index`: the next
section's first setting, or back to the start of this section and then the
one before. Stays put at either end.
*/
export const sectionStep = (
  parameters: readonly Parameter[],
  index: number,
  direction: 1 | -1
): number => {
  const groupAt = (at: number) => parameters[at]?.group
  if (direction === 1) {
    let next = index
    while (next < parameters.length && groupAt(next) === groupAt(index)) {
      next++
    }

    return next < parameters.length ? next : index
  }

  const startOf = (at: number) => {
    let start = at
    while (start > 0 && groupAt(start - 1) === groupAt(at)) {
      start--
    }

    return start
  }

  const start = startOf(index)
  return start === 0 || start < index ? start : startOf(start - 1)
}

/**
A setting's name for a message: "Filter cutoff", "Kick tune".
*/
export const parameterName = (parameter: Parameter): string => {
  const group = parameter.group.replace(/^Pad: /v, '')
  const { label } = parameter
  // Keep FM as it is; lower the rest ("Cutoff" → "cutoff").
  const word = /^\p{Uppercase_Letter}{2}/v.test(label)
    ? label
    : `${label[0]!.toLowerCase()}${label.slice(1)}`
  return `${group} ${word}`
}
