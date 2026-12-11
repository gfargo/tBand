import { KITS } from '../drums/kits.js'
import {
  defaultEffects,
  defaultSynth,
  envelope,
  freeLfo,
  oscillator,
  syncedLfo,
  type Effects,
  type Lfo,
  type ModulationSlot,
  type Sound,
  type SynthPatch,
  type TrackKind,
} from '../engine/patch.js'

type SoundOptions = {
  synth?: Partial<SynthPatch>
  effects?: Partial<Effects>
  lfo1?: Lfo
  lfo2?: Lfo
  matrix?: ModulationSlot[]
  trim?: number
  strum?: number
}

const synthSound = (
  kind: TrackKind,
  name: string,
  description: string,
  options: SoundOptions
): Sound => ({
  name,
  description,
  kind,
  synth: defaultSynth(options.synth),
  lfo1: options.lfo1 ?? freeLfo('sine', 5),
  lfo2: options.lfo2 ?? freeLfo('triangle', 0.3),
  matrix: options.matrix ?? [],
  effects: defaultEffects(options.effects),
  volume: 0.8,
  trim: options.trim ?? 1,
  ...(options.strum !== undefined && { strum: options.strum }),
})

const slot = (
  source: ModulationSlot['source'],
  destination: ModulationSlot['destination'],
  amount: number
): ModulationSlot => ({ source, destination, amount })

const DRUM_EFFECTS: Record<string, Partial<Effects>> = {
  Circuit: { reverbSend: 0.08 },
  Studio: { reverbSend: 0.12 },
  Dusty: { reverbSend: 0.1, filterCutoff: 9000 },
  Boom: { reverbSend: 0.06, drive: 1.4 },
  Brush: { reverbSend: 0.22 },
  Clank: { reverbSend: 0.18, drive: 1.6 },
  Chip: { reverbSend: 0.04 },
  Hand: { reverbSend: 0.2 },
}

const DRUM_TRIM: Record<string, number> = {
  Circuit: 0.9,
  Studio: 1.14,
  Dusty: 0.8,
  Boom: 0.62,
  Brush: 1.09,
  Clank: 0.56,
  Chip: 0.97,
  Hand: 1.04,
}

export const DRUM_SOUNDS: readonly Sound[] = KITS.map((kit) => ({
  name: kit.name,
  description: kit.description,
  kind: 'drums',
  drumKit: kit.name,
  pads: {},
  lfo1: freeLfo('sine', 2),
  lfo2: freeLfo('triangle', 0.25),
  matrix: [],
  effects: defaultEffects(DRUM_EFFECTS[kit.name] ?? {}),
  volume: 0.8,
  trim: DRUM_TRIM[kit.name] ?? 1,
}))

export const BASS_SOUNDS: readonly Sound[] = [
  synthSound(
    'bass',
    'Round Sub',
    'Deep sine-and-triangle sub, felt more than heard',
    {
      synth: {
        osc1: oscillator('sine'),
        osc2: oscillator('triangle', { semitones: 12, level: 0.25 }),
        cutoff: 900,
        resonance: 0.05,
        filterEnvAmount: 0.6,
        keyTrack: 0.2,
        ampEnv: envelope(0.004, 0.3, 0.85, 0.12),
        mono: true,
        glide: 0.02,
        velocity: 0.4,
      },
      effects: { reverbSend: 0.02 },
      trim: 0.89,
    }
  ),
  synthSound('bass', 'Rubber', 'Bouncy filtered saw with a quick envelope', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('square', { semitones: -12, level: 0.5 }),
      cutoff: 320,
      resonance: 0.45,
      filterEnvAmount: 3,
      filterEnv: envelope(0.002, 0.18, 0.1, 0.1),
      ampEnv: envelope(0.003, 0.25, 0.7, 0.1),
      mono: true,
      glide: 0.03,
    },
    effects: { reverbSend: 0.04 },
    trim: 0.8,
  }),
  synthSound(
    'bass',
    'Acid Squelch',
    'Resonant saw that squeals as notes slide',
    {
      synth: {
        osc1: oscillator('saw'),
        cutoff: 260,
        resonance: 0.82,
        filterEnvAmount: 3.6,
        filterEnv: envelope(0.001, 0.22, 0, 0.08),
        ampEnv: envelope(0.002, 0.3, 0.75, 0.06),
        keyTrack: 0.6,
        mono: true,
        glide: 0.06,
        velocity: 0.7,
      },
      matrix: [slot('velocity', 'cutoff', 0.25)],
      effects: {
        drive: 2,
        delayMix: 0.15,
        delayTime: '1/8t',
        reverbSend: 0.04,
      },
      trim: 0.41,
    }
  ),
  synthSound('bass', 'Pluck', 'Short, round pluck for busy lines', {
    synth: {
      osc1: oscillator('triangle'),
      osc2: oscillator('square', { semitones: 12, level: 0.2 }),
      cutoff: 500,
      resonance: 0.2,
      filterEnvAmount: 2.5,
      filterEnv: envelope(0.001, 0.12, 0, 0.1),
      ampEnv: envelope(0.002, 0.28, 0, 0.12),
    },
    effects: { reverbSend: 0.06 },
    trim: 1.25,
  }),
  synthSound('bass', 'Wood', 'Woody, upright-ish thump', {
    synth: {
      osc1: oscillator('sine'),
      osc2: oscillator('sine', { semitones: 19, level: 0 }),
      fm: 0.6,
      noise: 0.05,
      cutoff: 700,
      resonance: 0.1,
      filterEnvAmount: 1.5,
      filterEnv: envelope(0.001, 0.08, 0.2, 0.1),
      ampEnv: envelope(0.002, 0.5, 0.2, 0.15),
      modEnv: envelope(0.001, 0.06, 0, 0.05),
      velocity: 0.8,
    },
    matrix: [slot('modEnv', 'fm', 0.5)],
    effects: { reverbSend: 0.1 },
    trim: 1.25,
  }),
  synthSound('bass', 'Growl', 'Detuned saws with a wobbling filter', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('saw', { detune: 14, level: 0.9 }),
      cutoff: 420,
      resonance: 0.55,
      filterEnvAmount: 1,
      ampEnv: envelope(0.004, 0.2, 0.9, 0.1),
      mono: true,
      glide: 0.04,
      unison: 1,
      unisonDetune: 10,
    },
    lfo1: syncedLfo('sine', '1/8'),
    matrix: [slot('lfo1', 'cutoff', 0.35)],
    effects: { drive: 2.5, reverbSend: 0.03 },
    trim: 0.27,
  }),
  synthSound(
    'bass',
    'FM Slap',
    'Bright FM attack that settles into a round tone',
    {
      synth: {
        osc1: oscillator('sine'),
        osc2: oscillator('sine', { semitones: 12, level: 0 }),
        fm: 1.2,
        cutoff: 2600,
        resonance: 0.1,
        filterEnvAmount: 0.8,
        ampEnv: envelope(0.001, 0.35, 0.45, 0.12),
        modEnv: envelope(0.001, 0.12, 0, 0.1),
        velocity: 0.8,
      },
      matrix: [slot('modEnv', 'fm', 0.7), slot('velocity', 'fm', 0.2)],
      effects: { reverbSend: 0.05 },
      trim: 1.25,
    }
  ),
  synthSound('bass', 'Chip', '8-bit pulse bass', {
    synth: {
      osc1: oscillator('pulse'),
      pulseWidth: 0.25,
      cutoff: 8000,
      resonance: 0,
      filterEnvAmount: 0,
      keyTrack: 0,
      ampEnv: envelope(0.001, 0.05, 0.8, 0.03),
      mono: true,
      velocity: 0.2,
    },
    effects: { reverbSend: 0.02 },
    trim: 0.77,
  }),
]

export const CHORD_SOUNDS: readonly Sound[] = [
  synthSound('chords', 'Glass Keys', 'Clear electric-piano style keys', {
    synth: {
      osc1: oscillator('sine'),
      osc2: oscillator('sine', { semitones: 14, level: 0 }),
      fm: 0.9,
      cutoff: 4000,
      resonance: 0.05,
      filterEnvAmount: 0.5,
      ampEnv: envelope(0.002, 1.2, 0.35, 0.4),
      modEnv: envelope(0.001, 0.25, 0.1, 0.3),
      velocity: 0.7,
    },
    lfo1: freeLfo('sine', 4.5),
    matrix: [slot('modEnv', 'fm', 0.4), slot('lfo1', 'pan', 0.2)],
    effects: { chorusMix: 0.25, reverbSend: 0.25 },
    trim: 0.41,
  }),
  synthSound('chords', 'Warm Pad', 'Slow, soft detuned pad', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('saw', { detune: 9, level: 0.8 }),
      cutoff: 1100,
      resonance: 0.15,
      filterEnvAmount: 0.8,
      filterEnv: envelope(0.6, 1, 0.6, 1),
      ampEnv: envelope(0.45, 0.8, 0.85, 1.2),
      unison: 1,
      unisonDetune: 14,
      velocity: 0.3,
    },
    lfo2: freeLfo('triangle', 0.2),
    matrix: [slot('lfo2', 'cutoff', 0.12)],
    effects: { chorusMix: 0.4, reverbSend: 0.45 },
    trim: 0.2,
  }),
  synthSound('chords', 'Organ', 'Drawbar-style organ with a little wobble', {
    synth: {
      osc1: oscillator('sine'),
      osc2: oscillator('sine', { semitones: 12, level: 0.6 }),
      noise: 0.01,
      cutoff: 6000,
      resonance: 0,
      filterEnvAmount: 0,
      keyTrack: 0,
      ampEnv: envelope(0.008, 0.05, 1, 0.06),
      velocity: 0.1,
    },
    lfo1: freeLfo('sine', 6.2),
    matrix: [slot('lfo1', 'pitch', 0.004), slot('lfo1', 'amp', 0.08)],
    effects: { drive: 1.3, chorusMix: 0.35, chorusRate: 5.5, reverbSend: 0.2 },
    trim: 0.19,
  }),
  synthSound('chords', 'Strum', 'Plucked strings, notes rolled low to high', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('triangle', { semitones: 12, level: 0.3 }),
      cutoff: 1400,
      resonance: 0.2,
      filterEnvAmount: 2.2,
      filterEnv: envelope(0.001, 0.25, 0.15, 0.3),
      ampEnv: envelope(0.001, 0.9, 0.15, 0.35),
      keyTrack: 0.7,
      velocity: 0.7,
    },
    effects: { chorusMix: 0.15, reverbSend: 0.25 },
    trim: 0.6,
    strum: 0.022,
  }),
  synthSound('chords', 'Brass Stab', 'Punchy brassy stab', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('saw', { detune: -6, level: 0.8 }),
      cutoff: 700,
      resonance: 0.2,
      filterEnvAmount: 2.4,
      filterEnv: envelope(0.04, 0.25, 0.4, 0.2),
      ampEnv: envelope(0.02, 0.3, 0.6, 0.15),
      velocity: 0.8,
    },
    effects: { reverbSend: 0.2 },
    trim: 0.37,
  }),
  synthSound('chords', 'Super Saw', 'Big, wide trance-style saw stack', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('saw', { semitones: 12, detune: 5, level: 0.4 }),
      cutoff: 3200,
      resonance: 0.1,
      filterEnvAmount: 0.6,
      ampEnv: envelope(0.01, 0.4, 0.8, 0.35),
      unison: 3,
      unisonDetune: 22,
      velocity: 0.4,
    },
    effects: {
      chorusMix: 0.2,
      delayMix: 0.12,
      delayTime: '1/8',
      reverbSend: 0.3,
    },
    trim: 0.26,
  }),
  synthSound('chords', 'Bell', 'Glassy FM bells', {
    synth: {
      osc1: oscillator('sine'),
      osc2: oscillator('sine', { semitones: 7, detune: 2, level: 0 }),
      fm: 1.8,
      cutoff: 9000,
      resonance: 0,
      filterEnvAmount: 0,
      keyTrack: 0,
      ampEnv: envelope(0.001, 2.2, 0, 1.4),
      modEnv: envelope(0.001, 1, 0, 0.8),
      velocity: 0.7,
    },
    matrix: [slot('modEnv', 'fm', 0.5)],
    effects: { delayMix: 0.18, delayTime: '1/4', reverbSend: 0.4 },
    trim: 0.26,
  }),
  synthSound('chords', 'Lo-fi Keys', 'Warbly, dusty keys like a worn tape', {
    synth: {
      osc1: oscillator('triangle'),
      osc2: oscillator('sine', { semitones: 12, level: 0.3 }),
      noise: 0.03,
      cutoff: 1800,
      resonance: 0.1,
      filterEnvAmount: 0.6,
      ampEnv: envelope(0.003, 1, 0.3, 0.35),
      velocity: 0.6,
    },
    lfo1: freeLfo('sine', 0.7),
    lfo2: freeLfo('random', 3),
    matrix: [slot('lfo1', 'pitch', 0.012), slot('lfo2', 'pitch', 0.004)],
    effects: {
      drive: 1.5,
      filterCutoff: 5000,
      chorusMix: 0.3,
      reverbSend: 0.25,
    },
    trim: 0.34,
  }),
]

export const LEAD_SOUNDS: readonly Sound[] = [
  synthSound('lead', 'Soft Square', 'Mellow square lead with gentle vibrato', {
    synth: {
      osc1: oscillator('square'),
      cutoff: 1800,
      resonance: 0.15,
      filterEnvAmount: 0.8,
      ampEnv: envelope(0.01, 0.3, 0.8, 0.2),
      mono: true,
      glide: 0.03,
    },
    lfo1: syncedLfo('sine', '1/8t'),
    matrix: [slot('lfo1', 'pitch', 0.012)],
    effects: { delayMix: 0.2, reverbSend: 0.2 },
    trim: 0.52,
  }),
  synthSound('lead', 'Saw Lead', 'Bright, cutting saw lead', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('saw', { detune: 8, level: 0.7 }),
      cutoff: 2600,
      resonance: 0.25,
      filterEnvAmount: 1.2,
      ampEnv: envelope(0.004, 0.3, 0.8, 0.18),
      mono: true,
      glide: 0.02,
    },
    effects: { delayMix: 0.18, delayTime: '1/8', reverbSend: 0.18 },
    trim: 0.55,
  }),
  synthSound('lead', 'Whistle', 'Breathy sine whistle', {
    synth: {
      osc1: oscillator('sine'),
      noise: 0.08,
      cutoff: 1300,
      resonance: 0.25,
      filterEnvAmount: 0,
      keyTrack: 1,
      ampEnv: envelope(0.05, 0.2, 0.9, 0.2),
      mono: true,
      glide: 0.06,
      velocity: 0.4,
    },
    lfo1: freeLfo('sine', 5.5),
    matrix: [slot('lfo1', 'pitch', 0.015)],
    effects: { reverbSend: 0.35 },
    trim: 0.5,
  }),
  synthSound(
    'lead',
    'Sync Sweep',
    'Tearing, sweeping lead (FM stands in for hard sync)',
    {
      synth: {
        osc1: oscillator('saw'),
        osc2: oscillator('saw', { semitones: 7, level: 0 }),
        fm: 0.8,
        cutoff: 3000,
        resonance: 0.2,
        filterEnvAmount: 0.8,
        ampEnv: envelope(0.003, 0.3, 0.8, 0.15),
        modEnv: envelope(0.001, 0.5, 0.1, 0.2),
        mono: true,
      },
      matrix: [slot('modEnv', 'osc2Pitch', 1), slot('modEnv', 'fm', 0.3)],
      effects: { drive: 1.6, delayMix: 0.15, reverbSend: 0.15 },
      trim: 0.45,
    }
  ),
  synthSound('lead', 'Flute-ish', 'Soft, airy flute-like tone', {
    synth: {
      osc1: oscillator('triangle'),
      osc2: oscillator('sine', { semitones: 12, level: 0.2 }),
      noise: 0.06,
      cutoff: 2200,
      resonance: 0.1,
      filterEnvAmount: 0.4,
      ampEnv: envelope(0.06, 0.2, 0.85, 0.15),
      velocity: 0.5,
    },
    lfo1: freeLfo('sine', 5),
    matrix: [slot('lfo1', 'amp', 0.08), slot('lfo1', 'pitch', 0.006)],
    effects: { reverbSend: 0.3 },
    trim: 0.64,
  }),
  synthSound(
    'lead',
    'Chip',
    '8-bit pulse lead with an arpeggio-style vibrato',
    {
      synth: {
        osc1: oscillator('pulse'),
        pulseWidth: 0.125,
        cutoff: 9000,
        resonance: 0,
        filterEnvAmount: 0,
        keyTrack: 0,
        ampEnv: envelope(0.001, 0.1, 0.7, 0.05),
        mono: true,
        velocity: 0.2,
      },
      lfo1: syncedLfo('square', '1/16'),
      matrix: [slot('lfo1', 'pulseWidth', 0.3)],
      effects: { delayMix: 0.12, delayTime: '1/16', reverbSend: 0.05 },
      trim: 0.54,
    }
  ),
  synthSound('lead', 'Mono Glide', 'Fat mono lead that slides between notes', {
    synth: {
      osc1: oscillator('saw'),
      osc2: oscillator('square', { semitones: -12, level: 0.6 }),
      cutoff: 1500,
      resonance: 0.35,
      filterEnvAmount: 1.6,
      filterEnv: envelope(0.01, 0.4, 0.3, 0.2),
      ampEnv: envelope(0.005, 0.3, 0.85, 0.15),
      mono: true,
      glide: 0.12,
      unison: 1,
      unisonDetune: 8,
    },
    effects: { drive: 1.4, delayMix: 0.15, delayTime: '1/4', reverbSend: 0.2 },
    trim: 0.24,
  }),
  synthSound(
    'lead',
    'Pluck Arp',
    'Short pluck with tempo delay, made for fast runs',
    {
      synth: {
        osc1: oscillator('saw'),
        osc2: oscillator('square', { semitones: 12, level: 0.3 }),
        cutoff: 900,
        resonance: 0.3,
        filterEnvAmount: 3,
        filterEnv: envelope(0.001, 0.15, 0, 0.1),
        ampEnv: envelope(0.001, 0.25, 0, 0.12),
        velocity: 0.7,
      },
      effects: {
        delayMix: 0.35,
        delayTime: '1/8t',
        delayFeedback: 0.45,
        reverbSend: 0.25,
      },
      trim: 1.16,
    }
  ),
]

export const LIBRARY: Record<TrackKind, readonly Sound[]> = {
  drums: DRUM_SOUNDS,
  bass: BASS_SOUNDS,
  chords: CHORD_SOUNDS,
  lead: LEAD_SOUNDS,
}

export const findSound = (
  kind: TrackKind,
  name: string | undefined
): Sound | undefined =>
  LIBRARY[kind].find(
    (sound) => sound.name.toLowerCase() === name?.toLowerCase()
  )
