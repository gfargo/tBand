import type { Character, DrumParameters } from './synth.js'
import type { PadId } from './pads.js'

export type Kit = {
  name: string
  description: string
  character?: Character
  voices: Record<PadId, DrumParameters>
}

const circuit: Kit = {
  name: 'Circuit',
  description:
    'Analog drum machine: round kick, snappy snare, tight metal hats',
  voices: {
    kick: {
      kind: 'kick',
      pitch: 52,
      pitchStart: 165,
      pitchDecay: 0.035,
      decay: 0.32,
      click: 0.25,
      drive: 1.4,
    },
    snare: {
      kind: 'snare',
      tones: [180, 330],
      toneDecay: 0.06,
      toneLevel: 0.7,
      noiseDecay: 0.11,
      noiseLevel: 0.6,
      brightness: 1800,
    },
    clap: {
      kind: 'clap',
      frequency: 1250,
      bursts: 4,
      spacing: 0.01,
      decay: 0.12,
    },
    rim: { kind: 'rim', frequency: 1650, decay: 0.012 },
    closedHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.035,
      noise: 0.2,
      highpass: 7000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.22,
      noise: 0.2,
      highpass: 6500,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 95, bend: 1.5, decay: 0.2, noise: 0.15 },
    midTom: { kind: 'tom', pitch: 135, bend: 1.5, decay: 0.17, noise: 0.15 },
    highTom: { kind: 'tom', pitch: 185, bend: 1.5, decay: 0.15, noise: 0.15 },
    crash: {
      kind: 'metal',
      ratio: 1.6,
      decay: 0.75,
      noise: 0.55,
      highpass: 4500,
      bell: 0,
    },
    ride: {
      kind: 'metal',
      ratio: 1.25,
      decay: 0.6,
      noise: 0.2,
      highpass: 3500,
      bell: 0.25,
    },
    cowbell: { kind: 'cowbell', frequencies: [560, 835], decay: 0.12 },
  },
}

const studio: Kit = {
  name: 'Studio',
  description: 'Closer to a real kit: tight kick, wide snare, airy cymbals',
  character: { tone: 14_000 },
  voices: {
    kick: {
      kind: 'kick',
      pitch: 58,
      pitchStart: 120,
      pitchDecay: 0.02,
      decay: 0.14,
      click: 0.6,
      drive: 1.8,
    },
    snare: {
      kind: 'snare',
      tones: [200, 285],
      toneDecay: 0.07,
      toneLevel: 0.45,
      noiseDecay: 0.17,
      noiseLevel: 0.9,
      brightness: 1200,
    },
    clap: {
      kind: 'clap',
      frequency: 1050,
      bursts: 3,
      spacing: 0.012,
      decay: 0.16,
    },
    rim: { kind: 'rim', frequency: 1900, decay: 0.018 },
    closedHat: {
      kind: 'metal',
      ratio: 1.4,
      decay: 0.045,
      noise: 0.6,
      highpass: 8000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1.4,
      decay: 0.3,
      noise: 0.6,
      highpass: 7000,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 82, bend: 1.25, decay: 0.32, noise: 0.35 },
    midTom: { kind: 'tom', pitch: 112, bend: 1.25, decay: 0.26, noise: 0.35 },
    highTom: { kind: 'tom', pitch: 150, bend: 1.25, decay: 0.22, noise: 0.35 },
    crash: {
      kind: 'metal',
      ratio: 1.9,
      decay: 1.1,
      noise: 0.8,
      highpass: 3800,
      bell: 0,
    },
    ride: {
      kind: 'metal',
      ratio: 1.5,
      decay: 0.9,
      noise: 0.45,
      highpass: 3000,
      bell: 0.4,
    },
    cowbell: { kind: 'cowbell', frequencies: [600, 900], decay: 0.09 },
  },
}

const dusty: Kit = {
  name: 'Dusty',
  description: 'Lo-fi: crunchy, dark and a little worn, for boom bap and beats',
  character: { drive: 2.2, tone: 6500, bits: 10, hold: 2 },
  voices: {
    ...studio.voices,
    kick: {
      kind: 'kick',
      pitch: 55,
      pitchStart: 140,
      pitchDecay: 0.03,
      decay: 0.2,
      click: 0.45,
      drive: 2.5,
    },
    snare: {
      kind: 'snare',
      tones: [190, 260],
      toneDecay: 0.08,
      toneLevel: 0.6,
      noiseDecay: 0.14,
      noiseLevel: 0.8,
      brightness: 900,
    },
    closedHat: {
      kind: 'metal',
      ratio: 1.2,
      decay: 0.04,
      noise: 0.7,
      highpass: 5000,
      bell: 0,
    },
  },
}

const boom: Kit = {
  name: 'Boom',
  description: 'Long sub kick and crisp hats, for trap and modern hip hop',
  voices: {
    ...circuit.voices,
    kick: {
      kind: 'kick',
      pitch: 46,
      pitchStart: 110,
      pitchDecay: 0.05,
      decay: 0.75,
      click: 0.2,
      drive: 1.6,
    },
    snare: {
      kind: 'snare',
      tones: [210, 340],
      toneDecay: 0.04,
      toneLevel: 0.5,
      noiseDecay: 0.09,
      noiseLevel: 0.8,
      brightness: 2500,
    },
    clap: {
      kind: 'clap',
      frequency: 1400,
      bursts: 4,
      spacing: 0.009,
      decay: 0.18,
    },
    closedHat: {
      kind: 'metal',
      ratio: 1.1,
      decay: 0.025,
      noise: 0.35,
      highpass: 8500,
      bell: 0,
    },
  },
}

const brush: Kit = {
  name: 'Brush',
  description: 'Soft jazz kit: felt kick, swept snare, quiet ride and toms',
  character: { tone: 9000 },
  voices: {
    ...studio.voices,
    kick: {
      kind: 'kick',
      pitch: 62,
      pitchStart: 105,
      pitchDecay: 0.025,
      decay: 0.22,
      click: 0.05,
      drive: 1,
    },
    snare: {
      kind: 'snare',
      tones: [200, 310],
      toneDecay: 0.04,
      toneLevel: 0.25,
      noiseDecay: 0.24,
      noiseLevel: 0.9,
      brightness: 2600,
    },
    clap: {
      kind: 'clap',
      frequency: 1800,
      bursts: 2,
      spacing: 0.02,
      decay: 0.2,
    },
    rim: { kind: 'rim', frequency: 1400, decay: 0.02 },
    closedHat: {
      kind: 'metal',
      ratio: 1.2,
      decay: 0.05,
      noise: 0.5,
      highpass: 5500,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1.2,
      decay: 0.35,
      noise: 0.5,
      highpass: 5000,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 98, bend: 1.1, decay: 0.3, noise: 0.25 },
    midTom: { kind: 'tom', pitch: 130, bend: 1.1, decay: 0.26, noise: 0.25 },
    highTom: { kind: 'tom', pitch: 170, bend: 1.1, decay: 0.22, noise: 0.25 },
    ride: {
      kind: 'metal',
      ratio: 1.3,
      decay: 1.4,
      noise: 0.3,
      highpass: 2500,
      bell: 0.6,
    },
  },
}

const clank: Kit = {
  name: 'Clank',
  description:
    'Industrial: distorted kick, metal-sheet snare, clangs and scrapes',
  character: { drive: 3 },
  voices: {
    ...circuit.voices,
    kick: {
      kind: 'kick',
      pitch: 46,
      pitchStart: 220,
      pitchDecay: 0.02,
      decay: 0.4,
      click: 0.7,
      drive: 4,
    },
    snare: {
      kind: 'snare',
      tones: [240, 520],
      toneDecay: 0.05,
      toneLevel: 0.5,
      noiseDecay: 0.18,
      noiseLevel: 0.8,
      brightness: 1200,
    },
    clap: {
      kind: 'clap',
      frequency: 900,
      bursts: 5,
      spacing: 0.008,
      decay: 0.2,
    },
    rim: { kind: 'rim', frequency: 2400, decay: 0.03 },
    closedHat: {
      kind: 'metal',
      ratio: 0.7,
      decay: 0.06,
      noise: 0.1,
      highpass: 4000,
      bell: 0.3,
    },
    openHat: {
      kind: 'metal',
      ratio: 0.7,
      decay: 0.4,
      noise: 0.1,
      highpass: 3500,
      bell: 0.3,
    },
    lowTom: { kind: 'tom', pitch: 70, bend: 2.2, decay: 0.25, noise: 0.5 },
    midTom: { kind: 'tom', pitch: 105, bend: 2.2, decay: 0.2, noise: 0.5 },
    highTom: { kind: 'tom', pitch: 150, bend: 2.2, decay: 0.16, noise: 0.5 },
    crash: {
      kind: 'metal',
      ratio: 0.55,
      decay: 1.4,
      noise: 0.3,
      highpass: 1800,
      bell: 0.8,
    },
    ride: {
      kind: 'metal',
      ratio: 0.8,
      decay: 0.7,
      noise: 0.2,
      highpass: 2200,
      bell: 0.9,
    },
    cowbell: { kind: 'cowbell', frequencies: [430, 1010], decay: 0.18 },
  },
}

const chip: Kit = {
  name: 'Chip',
  description:
    '8-bit: blippy kick, noise snare, crunchy hats, like an old console',
  character: { bits: 5, hold: 4 },
  voices: {
    ...circuit.voices,
    kick: {
      kind: 'kick',
      pitch: 70,
      pitchStart: 300,
      pitchDecay: 0.04,
      decay: 0.15,
      click: 0,
      drive: 3,
    },
    snare: {
      kind: 'snare',
      tones: [220, 440],
      toneDecay: 0.03,
      toneLevel: 0.3,
      noiseDecay: 0.1,
      noiseLevel: 1,
      brightness: 1000,
    },
    closedHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.03,
      noise: 1,
      highpass: 6000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.18,
      noise: 1,
      highpass: 5500,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 110, bend: 3, decay: 0.15, noise: 0 },
    midTom: { kind: 'tom', pitch: 165, bend: 3, decay: 0.13, noise: 0 },
    highTom: { kind: 'tom', pitch: 220, bend: 3, decay: 0.11, noise: 0 },
  },
}

const hand: Kit = {
  name: 'Hand',
  description:
    'Hand percussion: frame-drum kick, claps, shakers, congas and bells',
  character: { tone: 11_000 },
  voices: {
    ...studio.voices,
    kick: {
      kind: 'kick',
      pitch: 75,
      pitchStart: 120,
      pitchDecay: 0.02,
      decay: 0.18,
      click: 0.15,
      drive: 1.2,
    },
    snare: {
      kind: 'clap',
      frequency: 1500,
      bursts: 3,
      spacing: 0.012,
      decay: 0.15,
    },
    clap: {
      kind: 'clap',
      frequency: 1100,
      bursts: 4,
      spacing: 0.009,
      decay: 0.1,
    },
    rim: { kind: 'rim', frequency: 900, decay: 0.05 },
    closedHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.045,
      noise: 1,
      highpass: 7000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.12,
      noise: 1,
      highpass: 6000,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 180, bend: 1.15, decay: 0.28, noise: 0.05 },
    midTom: { kind: 'tom', pitch: 240, bend: 1.15, decay: 0.22, noise: 0.05 },
    highTom: { kind: 'tom', pitch: 320, bend: 1.15, decay: 0.18, noise: 0.05 },
    cowbell: { kind: 'cowbell', frequencies: [780, 1170], decay: 0.12 },
  },
}

export const KITS: readonly Kit[] = [
  circuit,
  studio,
  dusty,
  boom,
  brush,
  clank,
  chip,
  hand,
]

export const findKit = (name: string | undefined): Kit | undefined =>
  KITS.find((kit) => kit.name.toLowerCase() === name?.toLowerCase())
