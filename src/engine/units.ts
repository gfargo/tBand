/**
Real-time building blocks: envelopes, oscillators, filters, LFOs and
effects. Each one processes a sample at a time and keeps its own state.
*/
import type { Envelope, FilterMode, LfoWave, Wave } from './patch.js'

const TAU = Math.PI * 2

/**
The loudest sample in a buffer.
*/
const bufferPeak = (buffer: Float32Array): number => {
  let peak = 0
  for (const value of buffer) {
    const level = Math.abs(value)
    if (level > peak) {
      peak = level
    }
  }

  return peak
}

export type EnvelopeStage = 'idle' | 'attack' | 'decay' | 'sustain' | 'release'

/**
ADSR with exponential-ish decay and release, linear attack.
*/
export class Adsr {
  stage: EnvelopeStage = 'idle'
  value = 0
  private releaseFrom = 0
  private releaseProgress = 0

  constructor(
    private settings: Envelope,
    private readonly sampleRate: number
  ) {}

  set(settings: Envelope): void {
    this.settings = settings
  }

  gate(): void {
    this.stage = 'attack'
  }

  release(): void {
    if (this.stage === 'idle' || this.stage === 'release') {
      return
    }

    this.stage = 'release'
    this.releaseFrom = this.value
    this.releaseProgress = 0
  }

  /**
  Advance by `frames` samples and return the level.
  */
  next(frames = 1): number {
    const { attack, decay, sustain, release } = this.settings
    const seconds = frames / this.sampleRate
    switch (this.stage) {
      case 'attack': {
        this.value += attack <= 0.0005 ? 1 : seconds / attack
        if (this.value >= 1) {
          this.value = 1
          this.stage = 'decay'
        }

        break
      }

      case 'decay': {
        const rate =
          decay <= 0.0005 ? 1 : 1 - Math.exp((-seconds * 4.6) / decay)
        this.value += (sustain - this.value) * rate
        if (Math.abs(this.value - sustain) < 0.0005) {
          this.value = sustain
          this.stage = 'sustain'
        }

        break
      }

      case 'sustain': {
        this.value = sustain
        break
      }

      case 'release': {
        this.releaseProgress += release <= 0.0005 ? 1 : seconds / release
        this.value = this.releaseFrom * Math.exp(-4.6 * this.releaseProgress)
        if (this.releaseProgress >= 1 || this.value < 0.0001) {
          this.value = 0
          this.stage = 'idle'
        }

        break
      }

      case 'idle': {
        this.value = 0
        break
      }
    }

    return this.value
  }

  get active(): boolean {
    return this.stage !== 'idle'
  }
}

/**
PolyBLEP correction: rounds off the jump in a saw or square so it doesn't
alias into a harsh fizz.
*/
const polyBlep = (phase: number, increment: number): number => {
  if (phase < increment) {
    const t = phase / increment
    return t + t - t * t - 1
  }

  if (phase > 1 - increment) {
    const t = (phase - 1) / increment
    return t * t + t + t + 1
  }

  return 0
}

export class Osc {
  phase = 0
  private triangle = 0
  private seed: number

  constructor(seed = 1) {
    const mixed = (seed * 2_654_435_761) >>> 0
    this.seed = mixed === 0 ? 1 : mixed
    this.phase = (this.seed % 1000) / 1000
  }

  /**
  One sample of `wave` at `increment` cycles per sample. `phaseOffset` is
  added for FM.
  */
  next(
    wave: Wave,
    increment: number,
    pulseWidth: number,
    phaseOffset = 0
  ): number {
    let phase = this.phase + phaseOffset
    phase -= Math.floor(phase)
    let value: number
    switch (wave) {
      case 'sine': {
        value = Math.sin(phase * TAU)
        break
      }

      case 'saw': {
        value = 2 * phase - 1 - polyBlep(phase, increment)
        break
      }

      case 'square':
      case 'pulse': {
        const width = wave === 'square' ? 0.5 : pulseWidth
        value = phase < width ? 1 : -1
        value += polyBlep(phase, increment)
        let shifted = phase + 1 - width
        shifted -= Math.floor(shifted)
        value -= polyBlep(shifted, increment)
        break
      }

      case 'triangle': {
        // Integrate a band-limited square: no harsh corners.
        let square = phase < 0.5 ? 1 : -1
        square += polyBlep(phase, increment)
        let shifted = phase + 0.5
        shifted -= Math.floor(shifted)
        square -= polyBlep(shifted, increment)
        this.triangle = increment * 4 * square + (1 - increment) * this.triangle
        value = this.triangle
        break
      }

      case 'noise': {
        this.seed ^= this.seed << 13
        this.seed >>>= 0
        this.seed ^= this.seed >>> 17
        this.seed ^= this.seed << 5
        this.seed >>>= 0
        value = (this.seed / 0xff_ff_ff_ff) * 2 - 1
        break
      }
    }

    this.phase += increment
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase)
    }

    return value
  }
}

/**
State-variable filter (topology-preserving transform): stable while the
cutoff moves every few samples, which a modulated synth filter needs.
*/
export class Svf {
  private ic1 = 0
  private ic2 = 0
  private g = 0
  private k = 2
  private a1 = 0
  private a2 = 0
  private a3 = 0

  constructor(private readonly sampleRate: number) {}

  /**
  `resonance` is 0-1; near 1 it rings.
  */
  set(cutoff: number, resonance: number): void {
    const frequency = Math.min(Math.max(cutoff, 20), this.sampleRate * 0.45)
    this.g = Math.tan((Math.PI * frequency) / this.sampleRate)
    this.k = 2 - 1.96 * Math.min(Math.max(resonance, 0), 1)
    this.a1 = 1 / (1 + this.g * (this.g + this.k))
    this.a2 = this.g * this.a1
    this.a3 = this.g * this.a2
  }

  process(input: number, mode: FilterMode): number {
    const v3 = input - this.ic2
    const v1 = this.a1 * this.ic1 + this.a2 * v3
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3
    this.ic1 = 2 * v1 - this.ic1
    this.ic2 = 2 * v2 - this.ic2
    if (mode === 'lowpass') {
      return v2
    }

    if (mode === 'bandpass') {
      return v1
    }

    return input - this.k * v1 - v2
  }

  reset(): void {
    this.ic1 = 0
    this.ic2 = 0
  }

  /**
  The largest value the filter still holds, 0 once it has settled.
  */
  peak(): number {
    return Math.max(Math.abs(this.ic1), Math.abs(this.ic2))
  }
}

/**
Low-frequency oscillator, -1 to 1.
*/
export class LfoUnit {
  phase = 0
  private held = 0
  private seed = 0x9e_37_79_b9

  next(wave: LfoWave, increment: number): number {
    const previous = this.phase
    this.phase += increment
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase)
    }

    const { phase } = this
    switch (wave) {
      case 'sine': {
        return Math.sin(phase * TAU)
      }

      case 'triangle': {
        return 1 - 4 * Math.abs(phase - 0.5)
      }

      case 'saw': {
        return 1 - 2 * phase
      }

      case 'square': {
        return phase < 0.5 ? 1 : -1
      }

      case 'random': {
        if (phase < previous || this.held === 0) {
          this.seed ^= this.seed << 13
          this.seed >>>= 0
          this.seed ^= this.seed >>> 17
          this.seed ^= this.seed << 5
          this.seed >>>= 0
          const value = (this.seed / 0xff_ff_ff_ff) * 2 - 1
          // Zero means "not drawn yet", so nudge it off zero.
          this.held = value === 0 ? 0.001 : value
        }

        return this.held
      }
    }
  }
}

/**
Soft saturation, normalized so `amount` changes the colour more than the
level. 1 = clean.
*/
export const saturate = (value: number, amount: number): number =>
  amount <= 1.01 ? value : Math.tanh(value * amount) / Math.tanh(amount)

/**
A delay line with fractional (interpolated) reads.
*/
export class DelayLine {
  private readonly buffer: Float32Array
  private index = 0

  constructor(length: number) {
    this.buffer = new Float32Array(Math.max(2, Math.ceil(length)))
  }

  write(value: number): void {
    this.buffer[this.index] = value
    this.index = (this.index + 1) % this.buffer.length
  }

  /**
  The sample written `delay` samples ago (1 = the last one).
  */
  read(delay: number): number {
    const { length } = this.buffer
    const clamped = Math.min(Math.max(delay, 1), length - 1)
    const position = this.index - clamped
    const base = Math.floor(position)
    const fraction = position - base
    const a = this.buffer[((base % length) + length) % length]!
    const b = this.buffer[(((base + 1) % length) + length) % length]!
    return a + (b - a) * fraction
  }

  clear(): void {
    this.buffer.fill(0)
  }

  /**
  The loudest sample in the line.
  */
  peak(): number {
    return bufferPeak(this.buffer)
  }
}

/**
Stereo chorus: two modulated delay taps, a quarter cycle apart.
*/
export class Chorus {
  private readonly left: DelayLine
  private readonly right: DelayLine
  private phase = 0

  constructor(private readonly sampleRate: number) {
    this.left = new DelayLine(sampleRate * 0.05)
    this.right = new DelayLine(sampleRate * 0.05)
  }

  process(
    input: [number, number],
    mix: number,
    rate: number,
    depth: number
  ): void {
    this.left.write(input[0])
    this.right.write(input[1])
    if (mix <= 0) {
      return
    }

    this.phase += rate / this.sampleRate
    if (this.phase >= 1) {
      this.phase -= 1
    }

    const base = 0.012 * this.sampleRate
    const swing = 0.006 * this.sampleRate * depth
    const left = this.left.read(base + swing * Math.sin(this.phase * TAU))
    const right = this.right.read(
      base + swing * Math.sin((this.phase + 0.25) * TAU)
    )
    input[0] = input[0] * (1 - mix * 0.5) + left * mix * 0.7
    input[1] = input[1] * (1 - mix * 0.5) + right * mix * 0.7
  }

  /**
  Move the sweep on by `frames`, as `process` would, without any audio.
  */
  advance(frames: number, mix: number, rate: number): void {
    if (mix <= 0) {
      return
    }

    this.phase += (rate * frames) / this.sampleRate
    this.phase -= Math.floor(this.phase)
  }

  /**
  The loudest sample still in the chorus.
  */
  peak(): number {
    return Math.max(this.left.peak(), this.right.peak())
  }
}

/**
Tempo-synced stereo delay, optionally bouncing between the sides.
*/
export class StereoDelay {
  private readonly left: DelayLine
  private readonly right: DelayLine
  private readonly damp = [0, 0]

  constructor(sampleRate: number) {
    this.left = new DelayLine(sampleRate * 2.1)
    this.right = new DelayLine(sampleRate * 2.1)
  }

  process(
    input: [number, number],
    mix: number,
    delayFrames: number,
    feedback: number,
    pingPong: boolean
  ): void {
    const left = this.left.read(delayFrames)
    const right = this.right.read(delayFrames)
    // Darken each repeat a little, like tape.
    this.damp[0] = this.damp[0]! + (left - this.damp[0]!) * 0.45
    this.damp[1] = this.damp[1]! + (right - this.damp[1]!) * 0.45
    const fb = Math.min(feedback, 0.95)
    if (pingPong) {
      const mono = (input[0] + input[1]) * 0.5
      this.left.write(mono + this.damp[1] * fb)
      this.right.write(this.damp[0] * fb)
    } else {
      this.left.write(input[0] + this.damp[0] * fb)
      this.right.write(input[1] + this.damp[1] * fb)
    }

    input[0] += left * mix
    input[1] += right * mix
  }

  clear(): void {
    this.left.clear()
    this.right.clear()
  }

  /**
  The loudest echo still to come back.
  */
  peak(): number {
    return Math.max(
      this.left.peak(),
      this.right.peak(),
      Math.abs(this.damp[0]!),
      Math.abs(this.damp[1]!)
    )
  }
}

class Comb {
  private readonly buffer: Float32Array
  private index = 0
  private store = 0

  constructor(size: number) {
    this.buffer = new Float32Array(size)
  }

  process(input: number, feedback: number, damping: number): number {
    const output = this.buffer[this.index]!
    this.store = output * (1 - damping) + this.store * damping
    this.buffer[this.index] = input + this.store * feedback
    this.index = (this.index + 1) % this.buffer.length
    return output
  }

  peak(): number {
    return Math.max(bufferPeak(this.buffer), Math.abs(this.store))
  }
}

class Allpass {
  private readonly buffer: Float32Array
  private index = 0

  constructor(size: number) {
    this.buffer = new Float32Array(size)
  }

  process(input: number): number {
    const buffered = this.buffer[this.index]!
    this.buffer[this.index] = input + buffered * 0.5
    this.index = (this.index + 1) % this.buffer.length
    return buffered - input
  }

  peak(): number {
    return bufferPeak(this.buffer)
  }
}

const COMB_SIZES = [1116, 1188, 1277, 1356, 1422, 1491]
const ALLPASS_SIZES = [556, 441, 341]
const SPREAD = 23

/**
A compact Schroeder-Moorer reverb (the Freeverb layout, fewer filters).
*/
export class Reverb {
  private readonly combs: [Comb[], Comb[]]
  private readonly allpasses: [Allpass[], Allpass[]]

  constructor(
    sampleRate: number,
    public size = 0.82,
    public damping = 0.35
  ) {
    const scale = sampleRate / 44_100
    const make = (offset: number) => ({
      combs: COMB_SIZES.map(
        (length) => new Comb(Math.round((length + offset) * scale))
      ),
      allpasses: ALLPASS_SIZES.map(
        (length) => new Allpass(Math.round((length + offset) * scale))
      ),
    })
    const left = make(0)
    const right = make(SPREAD)
    this.combs = [left.combs, right.combs]
    this.allpasses = [left.allpasses, right.allpasses]
  }

  process(input: [number, number]): void {
    const mono = (input[0] + input[1]) * 0.1
    for (let side = 0; side < 2; side++) {
      let sum = 0
      for (const comb of this.combs[side as 0 | 1]) {
        sum += comb.process(mono, this.size, this.damping)
      }

      for (const allpass of this.allpasses[side as 0 | 1]) {
        sum = allpass.process(sum)
      }

      input[side as 0 | 1] = sum
    }
  }

  /**
  The loudest sample still ringing in the reverb.
  */
  peak(): number {
    let peak = 0
    for (const unit of [...this.combs.flat(), ...this.allpasses.flat()]) {
      peak = Math.max(peak, unit.peak())
    }

    return peak
  }
}

/**
A gentle bus compressor, so four tracks playing at once sit together. The
engine's look-ahead limiter comes after it and keeps peaks under full scale.
*/
export class MasterBus {
  private envelope = 0
  private readonly attack: number
  private readonly release: number

  constructor(
    sampleRate: number,
    private readonly threshold = 0.5,
    private readonly ratio = 3
  ) {
    this.attack = Math.exp(-1 / (0.005 * sampleRate))
    this.release = Math.exp(-1 / (0.15 * sampleRate))
  }

  /**
  Gain reduction currently applied, 1 = none.
  */
  reduction = 1

  process(input: [number, number]): void {
    const level = Math.max(Math.abs(input[0]), Math.abs(input[1]))
    const coefficient = level > this.envelope ? this.attack : this.release
    this.envelope = level + (this.envelope - level) * coefficient
    let gain = 1
    if (this.envelope > this.threshold) {
      const over = this.envelope / this.threshold
      gain = over ** (1 / this.ratio - 1)
    }

    this.reduction = gain
    input[0] *= gain
    input[1] *= gain
  }

  /**
  Let `frames` of silence through: the level it follows falls as `process`
  would let it.
  */
  rest(frames: number): void {
    this.envelope *= this.release ** frames
    this.reduction =
      this.envelope > this.threshold
        ? (this.envelope / this.threshold) ** (1 / this.ratio - 1)
        : 1
  }
}
