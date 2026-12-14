/**
Sound settings. A patch is plain data, so kits can be saved as JSON, edited
on the Sound screen and changed while a loop plays.
*/

export type Wave = 'sine' | 'triangle' | 'saw' | 'square' | 'pulse' | 'noise'

export const WAVES: readonly Wave[] = [
  'sine',
  'triangle',
  'saw',
  'square',
  'pulse',
  'noise',
]

export type FilterMode = 'lowpass' | 'bandpass' | 'highpass'

export const FILTER_MODES: readonly FilterMode[] = [
  'lowpass',
  'bandpass',
  'highpass',
]

export type Envelope = {
  attack: number
  decay: number
  /**
  0-1.
  */
  sustain: number
  release: number
}

export type Oscillator = {
  wave: Wave
  /**
  Semitones, -24 to +24.
  */
  semitones: number
  /**
  Cents, -50 to +50.
  */
  detune: number
  level: number
}

export type LfoWave = 'sine' | 'triangle' | 'saw' | 'square' | 'random'

export const LFO_WAVES: readonly LfoWave[] = [
  'sine',
  'triangle',
  'saw',
  'square',
  'random',
]

/**
LFO speed synced to the tempo, as a fraction of a whole note.
*/
export const SYNC_DIVISIONS = [
  '4/1',
  '2/1',
  '1/1',
  '1/2',
  '1/4',
  '1/8',
  '1/8t',
  '1/16',
  '1/16t',
  '1/32',
] as const

export type SyncDivision = (typeof SYNC_DIVISIONS)[number]

export const divisionBeats = (division: SyncDivision): number => {
  const triplet = division.endsWith('t')
  const [top, bottom] = division.replace('t', '').split('/').map(Number)
  const beats = (4 * top!) / bottom!
  return triplet ? (beats * 2) / 3 : beats
}

export type Lfo = {
  wave: LfoWave
  /**
  Hz when free, ignored when synced.
  */
  rate: number
  sync: SyncDivision | undefined
}

export const MOD_SOURCES = [
  'lfo1',
  'lfo2',
  'modEnv',
  'velocity',
  'keyTrack',
  'tone',
  'space',
] as const

export type ModulationSource = (typeof MOD_SOURCES)[number]

export const MOD_DESTINATIONS = [
  'pitch',
  'cutoff',
  'resonance',
  'amp',
  'pan',
  'pulseWidth',
  'osc2Pitch',
  'fm',
  'trackCutoff',
  'drive',
  'delaySend',
  'reverbSend',
] as const

export type ModulationDestination = (typeof MOD_DESTINATIONS)[number]

/**
One line of the mod matrix. Amount is -1 to 1 and scales to each
destination's range (see `MOD_RANGES`).
*/
export type ModulationSlot = {
  source: ModulationSource
  destination: ModulationDestination
  amount: number
}

/**
What a full-scale (amount 1) modulation does to each destination.
*/
export const MOD_RANGES: Record<ModulationDestination, number> = {
  pitch: 12, // Semitones.
  osc2Pitch: 12, // Semitones.
  cutoff: 5, // Octaves.
  trackCutoff: 5, // Octaves.
  resonance: 0.9,
  amp: 1,
  pan: 1,
  pulseWidth: 0.45,
  fm: 4,
  drive: 4,
  delaySend: 1,
  reverbSend: 1,
}

export type Effects = {
  /**
  1 = clean, up to 8.
  */
  drive: number
  /**
  Track filter, after the voices. 20000 Hz lowpass = open.
  */
  filterMode: FilterMode
  filterCutoff: number
  filterResonance: number
  chorusMix: number
  chorusRate: number
  chorusDepth: number
  delayMix: number
  delayTime: SyncDivision
  delayFeedback: number
  pingPong: boolean
  /**
  How much goes to the shared reverb.
  */
  reverbSend: number
}

export type SynthPatch = {
  osc1: Oscillator
  osc2: Oscillator
  noise: number
  /**
  Osc 2 modulates the phase of osc 1, for bells, plucks and growls.
  */
  fm: number
  pulseWidth: number
  filterMode: FilterMode
  cutoff: number
  resonance: number
  /**
  Octaves the filter envelope opens the cutoff.
  */
  filterEnvAmount: number
  /**
  0 = the cutoff ignores the note, 1 = follows it fully.
  */
  keyTrack: number
  filterEnv: Envelope
  ampEnv: Envelope
  modEnv: Envelope
  /**
  Seconds to slide between notes.
  */
  glide: number
  mono: boolean
  /**
  Extra detuned copies per voice for a wider sound, 0-3.
  */
  unison: number
  unisonDetune: number
  /**
  How much velocity changes loudness, 0-1.
  */
  velocity: number
}

export type DrumPadTweak = {
  /**
  Semitones.
  */
  tune: number
  /**
  1 = as synthesized; lower cuts the tail short.
  */
  decay: number
  level: number
  pan: number
}

export type TrackKind = 'drums' | 'bass' | 'chords' | 'lead'

export const TRACK_KINDS: readonly TrackKind[] = [
  'drums',
  'bass',
  'chords',
  'lead',
]

export type Macros = {
  /**
  0-1, 0.5 = as the kit was made.
  */
  tone: number
  space: number
}

export type SampleMode = 'pitched' | 'keys'

export const SAMPLE_MODES: readonly SampleMode[] = ['pitched', 'keys']

/**
Everything one track sounds like. Drum kits name a set of drum sounds and
carry per-pad tweaks; the other tracks carry a synth patch.
*/
export type Sound = {
  name: string
  description: string
  kind: TrackKind
  synth?: SynthPatch
  /**
  Name of the drum kit this sound plays (drums only).
  */
  drumKit?: string
  /**
  The folder of WAVs a kit made with --samples came from (drums only), so a
  song finds the kit again when it's opened.
  */
  samples?: string
  /**
  The slice set this sound plays, by its folder name in tSoundKit's shared
  slices folder (cut in tSampler). On drums its slices are the pads, in pad
  order; on bass, chords and lead it's an instrument played from each note.
  */
  sampleSet?: string
  /**
  How bass, chords or lead play a slice set: `pitched` moves the nearest
  slice to each note, `keys` puts slice 1 on C3, slice 2 on the key above
  and so on.
  */
  sampleMode?: SampleMode
  pads?: Partial<Record<string, DrumPadTweak>>
  lfo1: Lfo
  lfo2: Lfo
  matrix: ModulationSlot[]
  effects: Effects
  /**
  0-1, the fader the user sees.
  */
  volume: number
  /**
  Hidden level match, so every kit sounds about as loud at the same fader.
  */
  trim?: number
  /**
  Seconds between the notes of a chord, low to high, like a strum. Chords
  only; 0 = all at once.
  */
  strum?: number
  /**
  Set for kits saved by the user.
  */
  user?: boolean
}

export const MATRIX_SLOTS = 6

export const defaultEffects = (overrides: Partial<Effects> = {}): Effects => ({
  drive: 1,
  filterMode: 'lowpass',
  filterCutoff: 20_000,
  filterResonance: 0,
  chorusMix: 0,
  chorusRate: 0.6,
  chorusDepth: 0.4,
  delayMix: 0,
  delayTime: '1/8',
  delayFeedback: 0.35,
  pingPong: true,
  reverbSend: 0.12,
  ...overrides,
})

export const envelope = (
  attack: number,
  decay: number,
  sustain: number,
  release: number
): Envelope => ({ attack, decay, sustain, release })

export const oscillator = (
  wave: Wave,
  overrides: Partial<Oscillator> = {}
): Oscillator => ({ wave, semitones: 0, detune: 0, level: 1, ...overrides })

export const defaultSynth = (
  overrides: Partial<SynthPatch> = {}
): SynthPatch => ({
  osc1: oscillator('saw'),
  osc2: oscillator('saw', { detune: 7, level: 0 }),
  noise: 0,
  fm: 0,
  pulseWidth: 0.5,
  filterMode: 'lowpass',
  cutoff: 2400,
  resonance: 0.2,
  filterEnvAmount: 1.5,
  keyTrack: 0.5,
  filterEnv: envelope(0.005, 0.3, 0.3, 0.3),
  ampEnv: envelope(0.005, 0.2, 0.8, 0.25),
  modEnv: envelope(0.01, 0.4, 0, 0.3),
  glide: 0,
  mono: false,
  unison: 0,
  unisonDetune: 12,
  velocity: 0.6,
  ...overrides,
})

export const freeLfo = (wave: LfoWave = 'sine', rate = 5): Lfo => ({
  wave,
  rate,
  sync: undefined,
})

export const syncedLfo = (wave: LfoWave, sync: SyncDivision): Lfo => ({
  wave,
  rate: 1,
  sync,
})

/**
A deep copy, so editing a track's sound never changes the kit it came from.
*/
export const cloneSound = (sound: Sound): Sound => structuredClone(sound)
