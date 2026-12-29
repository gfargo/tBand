import { midiToFrequency } from '../music/theory.js'
import {
  MOD_RANGES,
  type ModulationDestination,
  type ModulationSource,
  type ModulationSlot,
  type SynthPatch,
} from './patch.js'
import { Adsr, Osc, Svf } from './units.js'

/**
Samples between modulation updates. Envelopes for the filter and the mod
matrix move at this rate; the amp envelope runs every sample.
*/
export const CONTROL_RATE = 32

/**
Values that are the same for every voice of a track during one control
block: the track's LFOs and macros.
*/
export type TrackModulation = {
  lfo1: number
  lfo2: number
  /**
  Tone and space macros mapped to -1..1 (0 = as the kit was made).
  */
  tone: number
  space: number
  /**
  Where the pitch wheel is, in semitones, for the voices that follow it.
  */
  bend?: number
}

export type ModulationSums = Record<ModulationDestination, number>

export const emptySums = (): ModulationSums => ({
  pitch: 0,
  cutoff: 0,
  resonance: 0,
  amp: 0,
  pan: 0,
  pulseWidth: 0,
  osc2Pitch: 0,
  fm: 0,
  trackCutoff: 0,
  drive: 0,
  delaySend: 0,
  reverbSend: 0,
})

type VoiceSources = { modEnv: number; velocity: number; keyTrack: number }

const sourceValue = (
  source: ModulationSource,
  track: TrackModulation,
  voice: VoiceSources | undefined
): number => {
  switch (source) {
    case 'lfo1': {
      return track.lfo1
    }

    case 'lfo2': {
      return track.lfo2
    }

    case 'tone': {
      return track.tone
    }

    case 'space': {
      return track.space
    }

    case 'modEnv': {
      return voice?.modEnv ?? 0
    }

    case 'velocity': {
      return voice?.velocity ?? 0
    }

    case 'keyTrack': {
      return voice?.keyTrack ?? 0
    }
  }
}

/**
Add every matrix slot's contribution into `sums`. Per-voice sources
(mod envelope, velocity, key) are passed in; track sources come from
`track`.
*/
export const applyMatrix = (
  sums: ModulationSums,
  matrix: readonly ModulationSlot[],
  track: TrackModulation,
  voice: VoiceSources | undefined
): void => {
  for (const slot of matrix) {
    if (slot.amount === 0) {
      continue
    }

    const value = sourceValue(slot.source, track, voice)
    sums[slot.destination] += value * slot.amount * MOD_RANGES[slot.destination]
  }
}

const UNISON_SPREAD = [0, -1, 1, -0.5, 0.5]

/**
One note of a synth track: two oscillators (osc 2 can FM osc 1), noise, a
filter with its own envelope, an amp envelope and up to three extra
detuned copies for width.
*/
export class SynthVoice {
  note = -1
  velocity = 0
  /**
  Frames since the voice started, for stealing the oldest.
  */
  age = 0
  /**
  The key is down (or a recorded note's gate is open).
  */
  held = false
  /**
  Whether it follows the pitch wheel: a note a MIDI key plays, not the loop's.
  */
  bends = false
  private frequency = 440
  private targetFrequency = 440
  private glideCoefficient = 0
  private readonly osc1: Osc[] = []
  private readonly osc2: Osc[] = []
  private readonly noise = new Osc(97)
  private readonly filterLeft: Svf
  private readonly filterRight: Svf
  private readonly ampEnv: Adsr
  private readonly filterEnv: Adsr
  private readonly modEnv: Adsr
  private controlCountdown = 0
  private readonly sums = emptySums()
  private amp = 0
  private ampTarget = 0
  private pan = 0
  private increment1 = 0
  private increment2 = 0
  private pulseWidth = 0.5
  private fm = 0
  private readonly detunes = new Float64Array(4)

  constructor(
    private readonly sampleRate: number,
    seed: number
  ) {
    for (let index = 0; index < 4; index++) {
      this.osc1.push(new Osc(seed * 11 + index))
      this.osc2.push(new Osc(seed * 13 + index + 5))
    }

    this.filterLeft = new Svf(sampleRate)
    this.filterRight = new Svf(sampleRate)
    const flat = { attack: 0, decay: 0, sustain: 1, release: 0 }
    this.ampEnv = new Adsr(flat, sampleRate)
    this.filterEnv = new Adsr(flat, sampleRate)
    this.modEnv = new Adsr(flat, sampleRate)
  }

  get active(): boolean {
    return this.ampEnv.active
  }

  /**
  Loudness right now, for stealing the quietest voice.
  */
  get level(): number {
    return this.ampEnv.value
  }

  start(
    note: number,
    velocity: number,
    patch: SynthPatch,
    legato: boolean
  ): void {
    this.note = note
    this.velocity = velocity
    this.held = true
    this.targetFrequency = midiToFrequency(note)
    this.glideCoefficient =
      patch.glide > 0
        ? Math.exp(-CONTROL_RATE / (patch.glide * this.sampleRate * 0.3))
        : 0
    if (!legato || patch.glide <= 0 || !this.active) {
      this.frequency = this.targetFrequency
    }

    this.ampEnv.set(patch.ampEnv)
    this.filterEnv.set(patch.filterEnv)
    this.modEnv.set(patch.modEnv)
    if (!legato || !this.active) {
      this.age = 0
      this.ampEnv.gate()
      this.filterEnv.gate()
      this.modEnv.gate()
      if (!this.active || this.ampEnv.value < 0.01) {
        this.filterLeft.reset()
        this.filterRight.reset()
      }
    }

    this.controlCountdown = 0
  }

  release(): void {
    this.held = false
    this.ampEnv.release()
    this.filterEnv.release()
    this.modEnv.release()
  }

  /**
  Cut the note fast (about 3 ms), for voice stealing and all-notes-off.
  */
  kill(): void {
    this.held = false
    this.ampEnv.set({ attack: 0, decay: 0, sustain: 0, release: 0.003 })
    this.ampEnv.release()
  }

  private control(
    patch: SynthPatch,
    matrix: readonly ModulationSlot[],
    track: TrackModulation
  ): void {
    const frames = CONTROL_RATE
    const modulationLevel = this.modEnv.next(frames)
    const filterLevel = this.filterEnv.next(frames)
    if (this.glideCoefficient > 0) {
      this.frequency =
        this.targetFrequency +
        (this.frequency - this.targetFrequency) * this.glideCoefficient
    } else {
      this.frequency = this.targetFrequency
    }

    const { sums } = this
    for (const key of Object.keys(sums) as ModulationDestination[]) {
      sums[key] = 0
    }

    applyMatrix(sums, matrix, track, {
      modEnv: modulationLevel,
      velocity: this.velocity * 2 - 1,
      keyTrack: (this.note - 60) / 24,
    })

    const bend = this.bends ? (track.bend ?? 0) : 0
    const base = this.frequency * 2 ** ((sums.pitch + bend) / 12)
    this.increment1 =
      (base * 2 ** (patch.osc1.semitones / 12 + patch.osc1.detune / 1200)) /
      this.sampleRate
    this.increment2 =
      (base *
        2 **
          ((patch.osc2.semitones + sums.osc2Pitch) / 12 +
            patch.osc2.detune / 1200)) /
      this.sampleRate
    this.pulseWidth = Math.min(
      0.95,
      Math.max(0.05, patch.pulseWidth + sums.pulseWidth)
    )
    this.fm = Math.max(0, patch.fm + sums.fm)

    const keyOctaves = ((this.note - 60) / 12) * patch.keyTrack
    // The tone macro (-1..1) opens or closes the voice filter by 2 octaves.
    const octaves =
      keyOctaves +
      filterLevel * patch.filterEnvAmount +
      sums.cutoff +
      track.tone * 2
    const cutoff = patch.cutoff * 2 ** octaves
    const resonance = Math.min(
      0.98,
      Math.max(0, patch.resonance + sums.resonance)
    )
    this.filterLeft.set(cutoff, resonance)
    this.filterRight.set(cutoff, resonance)

    const velocityGain = 1 - patch.velocity + patch.velocity * this.velocity
    this.ampTarget = Math.max(0, velocityGain * (1 + sums.amp))
    this.pan = Math.max(-1, Math.min(1, sums.pan))
  }

  /**
  Add `count` frames to `left`/`right` starting at `offset`.
  */
  render(
    left: Float32Array,
    right: Float32Array,
    offset: number,
    count: number,
    patch: SynthPatch,
    matrix: readonly ModulationSlot[],
    track: TrackModulation
  ): void {
    const copies = 1 + Math.max(0, Math.min(3, Math.round(patch.unison)))
    const copyGain = 1 / Math.sqrt(copies)
    const level1 = patch.osc1.level
    const level2 = patch.osc2.level
    const { noise: noiseLevel, filterMode } = patch
    const end = offset + count
    const { detunes } = this
    for (let copy = 0; copy < copies; copy++) {
      detunes[copy] = 2 ** ((UNISON_SPREAD[copy]! * patch.unisonDetune) / 1200)
    }

    for (let frame = offset; frame < end; frame++) {
      if (this.controlCountdown <= 0) {
        this.control(patch, matrix, track)
        this.controlCountdown = CONTROL_RATE
      }

      this.controlCountdown--
      // Smooth the amp target so control-rate steps don't click.
      this.amp += (this.ampTarget - this.amp) * 0.01
      const envelope = this.ampEnv.next()
      let sumLeft = 0
      let sumRight = 0
      for (let copy = 0; copy < copies; copy++) {
        const spread = UNISON_SPREAD[copy]!
        const detune = detunes[copy]!
        const modulator =
          level2 > 0 || this.fm > 0
            ? this.osc2[copy]!.next(
                patch.osc2.wave,
                this.increment2 * detune,
                this.pulseWidth
              )
            : 0
        const carrier = this.osc1[copy]!.next(
          patch.osc1.wave,
          this.increment1 * detune,
          this.pulseWidth,
          this.fm > 0 ? (modulator * this.fm) / 6.283185 : 0
        )
        const sample = carrier * level1 + modulator * level2
        const width = copies > 1 ? spread * 0.8 : 0
        sumLeft += sample * (1 - width) * 0.5
        sumRight += sample * (1 + width) * 0.5
      }

      if (noiseLevel > 0) {
        const hiss = this.noise.next('noise', 0, 0.5) * noiseLevel * 0.5
        sumLeft += hiss
        sumRight += hiss
      }

      const gain = envelope * this.amp * copyGain * 0.8
      const outLeft = this.filterLeft.process(sumLeft, filterMode) * gain
      const outRight =
        copies > 1
          ? this.filterRight.process(sumRight, filterMode) * gain
          : outLeft
      const panLeft = this.pan > 0 ? 1 - this.pan : 1
      const panRight = this.pan < 0 ? 1 + this.pan : 1
      left[frame]! += outLeft * panLeft
      right[frame]! += (copies > 1 ? outRight : outLeft) * panRight
    }

    this.age += count
  }
}

/**
One drum hit: plays a rendered sound at a gain and pan. A choke cuts it
with a short fade, like an open hat closed by the closed hat. A held
slice-set note with `loopFrom` goes round from there each time it reaches
its end, until a choke fades it.
*/
export class SampleVoice {
  position = 0
  fadeOut = 0
  private fadeLength = 1
  private fading = false

  readonly gain: number
  readonly pan: number
  readonly chokeGroup: string | undefined
  readonly pad: string
  readonly loopFrom?: number

  /**
  `gain` and `pan` place the sound; `chokeGroup` is the group of hits that
  cut it; `pad` names it; `loopFrom` is where a held note goes round from.
  */
  constructor(
    readonly sound: Float32Array,
    {
      gain,
      pan,
      chokeGroup,
      pad,
      loopFrom,
    }: {
      gain: number
      pan: number
      chokeGroup?: string | undefined
      pad: string
      loopFrom?: number
    }
  ) {
    this.gain = gain
    this.pan = pan
    this.chokeGroup = chokeGroup
    this.pad = pad
    if (loopFrom !== undefined) {
      this.loopFrom = loopFrom
    }
  }

  get done(): boolean {
    return (
      (this.position >= this.sound.length && !this.loops) ||
      (this.fading && this.fadeOut <= 0)
    )
  }

  private get loops(): boolean {
    return (
      this.loopFrom !== undefined &&
      this.loopFrom >= 0 &&
      this.loopFrom < this.sound.length
    )
  }

  get isFading(): boolean {
    return this.fading
  }

  choke(sampleRate: number, seconds = 0.004): void {
    const length = Math.max(1, Math.round(sampleRate * seconds))
    if (this.fading) {
      // A shorter fade, such as a mono note cutting a long release, takes
      // over from the level the fade has reached.
      if (length < this.fadeOut) {
        this.fadeLength = (this.fadeLength * length) / this.fadeOut
        this.fadeOut = length
      }

      return
    }

    this.fading = true
    this.fadeOut = length
    this.fadeLength = this.fadeOut
  }

  /**
  Add `count` frames, read at `rate` times the usual speed: past 1 it sounds
  higher, for a note bent with the pitch wheel.
  */
  render(
    left: Float32Array,
    right: Float32Array,
    offset: number,
    count: number,
    rate = 1
  ): void {
    const { sound } = this
    const leftGain = this.gain * Math.min(1, 1 - this.pan)
    const rightGain = this.gain * Math.min(1, 1 + this.pan)
    const end = offset + count
    const { loops } = this
    // Until the wheel moves, it plays sample for sample.
    const straight = rate === 1 && Number.isSafeInteger(this.position)
    for (let frame = offset; frame < end; frame++) {
      if (this.position >= sound.length) {
        if (!loops) {
          return
        }

        const from = this.loopFrom!
        this.position =
          from + ((this.position - sound.length) % (sound.length - from))
      }

      let sample = straight ? sound[this.position++]! : this.readBetween(rate)
      if (this.fading) {
        if (this.fadeOut <= 0) {
          return
        }

        sample *= this.fadeOut / this.fadeLength
        this.fadeOut--
      }

      left[frame]! += sample * leftGain
      right[frame]! += sample * rightGain
    }
  }

  /**
  The sound between two samples, moving on by `rate`.
  */
  private readBetween(rate: number): number {
    const { sound, position } = this
    const at = Math.floor(position)
    const sample = sound[at]!
    const after = at + 1 < sound.length ? at + 1 : this.loopFrom
    const next = after === undefined ? 0 : (sound[after] ?? 0)
    this.position += rate
    return sample + (next - sample) * (position - at)
  }
}
