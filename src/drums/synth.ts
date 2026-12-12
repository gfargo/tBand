/**
Every drum sound in tDrums is made here from oscillators, noise and
envelopes. No recordings are used, so the sounds are original and the
package stays small.
*/
import {
  crush,
  drive,
  fadeEdges,
  filter,
  noise,
  normalize,
  trimSilence,
} from '@gfargo/tsoundkit/dsp'

export const SYNTH_RATE = 44_100

export type KickParameters = {
  kind: 'kick'
  /**
  Resting pitch in Hz.
  */
  pitch: number
  /**
  Pitch at the moment of the hit; the drop gives the kick its punch.
  */
  pitchStart: number
  pitchDecay: number
  decay: number
  click: number
  drive: number
}

export type SnareParameters = {
  kind: 'snare'
  tones: [number, number]
  toneDecay: number
  toneLevel: number
  noiseDecay: number
  noiseLevel: number
  /**
  Lowest frequency of the snare wires' rattle.
  */
  brightness: number
}

export type ClapParameters = {
  kind: 'clap'
  frequency: number
  bursts: number
  spacing: number
  decay: number
}

export type RimParameters = {
  kind: 'rim'
  frequency: number
  decay: number
}

export type MetalParameters = {
  kind: 'metal'
  /**
  Scales the six inharmonic oscillators that make a cymbal shimmer.
  */
  ratio: number
  decay: number
  /**
  0 = all oscillators, 1 = all noise.
  */
  noise: number
  highpass: number
  /**
  Extra low partials for a ride's bell.
  */
  bell: number
}

export type TomParameters = {
  kind: 'tom'
  pitch: number
  bend: number
  decay: number
  noise: number
}

export type CowbellParameters = {
  kind: 'cowbell'
  frequencies: [number, number]
  decay: number
}

export type DrumParameters =
  | KickParameters
  | SnareParameters
  | ClapParameters
  | RimParameters
  | MetalParameters
  | TomParameters
  | CowbellParameters

export type Character = {
  /**
  Saturation applied to the finished sound.
  */
  drive?: number
  /**
  Bit depth for a lo-fi sound.
  */
  bits?: number
  /**
  Hold every sample this many times (sample-rate reduction).
  */
  hold?: number
  /**
  Low-pass the finished sound at this frequency.
  */
  tone?: number
}

const rate = SYNTH_RATE
const frames = (seconds: number) => Math.round(seconds * rate)

const kick = (p: KickParameters, random: () => number): Float32Array => {
  const length = frames(p.decay * 6 + 0.05)
  const out = new Float32Array(length)
  let phase = 0
  for (let index = 0; index < length; index++) {
    const t = index / rate
    const frequency =
      p.pitch + (p.pitchStart - p.pitch) * Math.exp(-t / p.pitchDecay)
    phase += (2 * Math.PI * frequency) / rate
    out[index] = Math.sin(phase) * Math.exp(-t / p.decay)
  }

  // A short, bright tick for the beater.
  const clickFrames = frames(0.004)
  const tick = new Float32Array(clickFrames)
  for (let index = 0; index < clickFrames; index++) {
    tick[index] = random() * (1 - index / clickFrames)
  }

  filter(tick, { type: 'highpass', frequency: 1500, q: 0.7, sampleRate: rate })
  for (const [index, value] of tick.entries()) {
    out[index]! += value * p.click
  }

  return drive(out, p.drive)
}

const snare = (p: SnareParameters, random: () => number): Float32Array => {
  const length = frames(Math.max(p.noiseDecay, p.toneDecay) * 6)
  const body = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const t = index / rate
    const envelope = Math.exp(-t / p.toneDecay)
    // The drum head bends slightly flat as it rings.
    const bend = 1 + 0.15 * Math.exp(-t / 0.01)
    body[index] =
      envelope *
      (Math.sin(2 * Math.PI * p.tones[0] * bend * t) +
        0.6 * Math.sin(2 * Math.PI * p.tones[1] * bend * t))
  }

  const wires = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    wires[index] = random() * Math.exp(-(index / rate) / p.noiseDecay)
  }

  filter(wires, {
    type: 'highpass',
    frequency: p.brightness,
    q: 0.7,
    sampleRate: rate,
  })
  filter(wires, {
    type: 'lowpass',
    frequency: 11_000,
    q: 0.7,
    sampleRate: rate,
  })
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    out[index] = body[index]! * p.toneLevel + wires[index]! * p.noiseLevel * 2
  }

  return out
}

const clap = (p: ClapParameters, random: () => number): Float32Array => {
  const tailStart = p.spacing * (p.bursts - 1)
  const length = frames(tailStart + p.decay * 6)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const t = index / rate
    let envelope = 0
    if (t < tailStart) {
      // Several hands, a few milliseconds apart.
      const sinceBurst = t % p.spacing
      envelope = Math.exp(-sinceBurst / 0.004)
    } else {
      envelope = Math.exp(-(t - tailStart) / p.decay)
    }

    out[index] = random() * envelope
  }

  filter(out, {
    type: 'bandpass',
    frequency: p.frequency,
    q: 1.1,
    sampleRate: rate,
  })
  filter(out, {
    type: 'highpass',
    frequency: p.frequency * 0.45,
    q: 0.7,
    sampleRate: rate,
  })
  return out
}

const rim = (p: RimParameters, random: () => number): Float32Array => {
  const length = frames(p.decay * 7)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const t = index / rate
    const envelope = Math.exp(-t / p.decay)
    out[index] =
      envelope *
      (Math.sin(2 * Math.PI * p.frequency * t) +
        0.5 * Math.sin(2 * Math.PI * p.frequency * 0.29 * t) +
        0.4 * random() * Math.exp(-t / 0.002))
  }

  return filter(out, {
    type: 'highpass',
    frequency: 300,
    q: 0.7,
    sampleRate: rate,
  })
}

// Six square waves at unrelated frequencies make the classic metallic noise.
const METAL_PARTIALS = [205.3, 304.4, 369.6, 522.7, 540, 800]

const metal = (p: MetalParameters, random: () => number): Float32Array => {
  const length = frames(p.decay * 5 + 0.02)
  const out = new Float32Array(length)
  const phases = METAL_PARTIALS.map(() => Math.abs(random()))
  const bellPhases = [Math.abs(random()), Math.abs(random())]
  for (let index = 0; index < length; index++) {
    const t = index / rate
    let tone = 0
    for (const [partial, frequency] of METAL_PARTIALS.entries()) {
      const cycle = (phases[partial]! + frequency * p.ratio * t) % 1
      tone += cycle < 0.5 ? 1 : -1
    }

    tone /= METAL_PARTIALS.length
    let bell = 0
    if (p.bell > 0) {
      bell =
        (Math.sin(2 * Math.PI * (bellPhases[0]! + 1180 * p.ratio * t)) +
          Math.sin(2 * Math.PI * (bellPhases[1]! + 1760 * p.ratio * t))) *
        Math.exp(-t / (p.decay * 0.6))
    }

    const envelope = Math.exp(-t / p.decay)
    out[index] =
      envelope * (tone * (1 - p.noise) + random() * p.noise) + bell * p.bell
  }

  filter(out, {
    type: 'highpass',
    frequency: p.highpass,
    q: 0.7,
    sampleRate: rate,
  })
  return filter(out, {
    type: 'highpass',
    frequency: p.highpass,
    q: 0.7,
    sampleRate: rate,
  })
}

const tom = (p: TomParameters, random: () => number): Float32Array => {
  const length = frames(p.decay * 6)
  const out = new Float32Array(length)
  let phase = 0
  for (let index = 0; index < length; index++) {
    const t = index / rate
    const frequency = p.pitch * (1 + (p.bend - 1) * Math.exp(-t / 0.05))
    phase += (2 * Math.PI * frequency) / rate
    out[index] =
      Math.exp(-t / p.decay) *
      (Math.sin(phase) +
        0.15 * Math.sin(phase * 2.2) +
        p.noise * random() * Math.exp(-t / 0.03))
  }

  return out
}

const cowbell = (p: CowbellParameters): Float32Array => {
  const length = frames(p.decay * 6)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const t = index / rate
    const square = (frequency: number) => ((frequency * t) % 1 < 0.5 ? 1 : -1)
    // A fast initial drop, then a longer ring.
    const envelope = 0.6 * Math.exp(-t / 0.015) + 0.4 * Math.exp(-t / p.decay)
    out[index] =
      envelope * (square(p.frequencies[0]) + square(p.frequencies[1]))
  }

  filter(out, {
    type: 'bandpass',
    frequency: (p.frequencies[0] + p.frequencies[1]) * 1.4,
    q: 1.2,
    sampleRate: rate,
  })
  return out
}

/**
Render one drum sound as mono audio at `SYNTH_RATE`, peaking at 0.9.
*/
export const synthesize = (
  parameters: DrumParameters,
  character: Character = {},
  seed = 1
): Float32Array => {
  const random = noise(seed)
  let out: Float32Array
  switch (parameters.kind) {
    case 'kick': {
      out = kick(parameters, random)
      break
    }

    case 'snare': {
      out = snare(parameters, random)
      break
    }

    case 'clap': {
      out = clap(parameters, random)
      break
    }

    case 'rim': {
      out = rim(parameters, random)
      break
    }

    case 'metal': {
      out = metal(parameters, random)
      break
    }

    case 'tom': {
      out = tom(parameters, random)
      break
    }

    case 'cowbell': {
      out = cowbell(parameters)
      break
    }
  }

  normalize(out)
  if (character.drive !== undefined) {
    drive(out, character.drive)
  }

  if (character.tone !== undefined) {
    filter(out, {
      type: 'lowpass',
      frequency: character.tone,
      q: 0.7,
      sampleRate: rate,
    })
  }

  if (character.bits !== undefined || character.hold !== undefined) {
    crush(out, character.bits ?? 16, character.hold ?? 1)
  }

  return fadeEdges(normalize(trimSilence(out)), rate)
}
