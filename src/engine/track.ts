import { PADS, type PadId } from '../drums/pads.js'
import {
  divisionBeats,
  type DrumPadTweak,
  type Lfo,
  type Sound,
} from './patch.js'
import { Chorus, LfoUnit, StereoDelay, Svf, saturate } from './units.js'
import {
  CONTROL_RATE,
  SampleVoice,
  SynthVoice,
  applyMatrix,
  emptySums,
  type TrackModulation,
} from './voice.js'

/**
Gives a drum track its pad sounds, already tuned and shortened by the
pad's tweak. The engine owns the cache.
*/
export type DrumSounds = (
  kit: string,
  pad: PadId,
  tweak: DrumPadTweak
) => Float32Array

/**
Gives a bass, chords or lead track playing a slice set (`sound.sampleSet`)
the sound for a note, already pitched, at `sampleRate`. Undefined plays
nothing: a note out of the set's range, or a set that isn't loaded.
*/
export type NoteSamples = {
  (sound: Sound, note: number, sampleRate: number): Float32Array | undefined
  /**
  The note ready to hold: for a slice with a loop, the sound up to the
  loop's end and where it goes round again from while the key is held.
  Without this, every note plays once.
  */
  held?: (
    sound: Sound,
    note: number,
    sampleRate: number
  ) => HeldSample | undefined
  /**
  Whether the set a sound plays is loaded at `sampleRate`. A track whose set
  isn't, such as one gone from the slices folder, plays its synth instead.
  */
  loaded?: (sound: Sound, sampleRate: number) => boolean
}

/**
A slice-set note to hold: once `sound` reaches its end it goes round again
from `loopFrom`, if it has one, until the note is let go.
*/
export type HeldSample = { sound: Float32Array; loopFrom?: number }

/**
The note a source gives to hold, or to play once where it has no `held`.
*/
export const heldSample = (
  source: NoteSamples,
  sound: Sound,
  note: number,
  sampleRate: number
): HeldSample | undefined => {
  if (source.held) {
    return source.held(sound, note, sampleRate)
  }

  const once = source(sound, note, sampleRate)
  return once === undefined ? undefined : { sound: once }
}

/**
A track with no slice sets to play.
*/
export const noNoteSamples: NoteSamples = () => undefined

/**
A note from a slice set, sounding: held until its key is let go, then faded
out over the sound's release.
*/
type NoteVoice = {
  note: number
  voice: SampleVoice
  held: boolean
  /**
  Whether it follows the pitch wheel.
  */
  bends: boolean
  /**
  Whether a key plays it over the loop.
  */
  solo: boolean
}

type HeldNote = { note: number; velocity: number; bends: boolean }

/**
How loud a slice plays at full velocity: slices are cut from recordings that
can peak at full scale, and a chord plays several at once.
*/
const SAMPLE_LEVEL = 0.6

export const DEFAULT_TWEAK: DrumPadTweak = {
  tune: 0,
  decay: 1,
  level: 1,
  pan: 0,
}

/**
Seconds over which a drum hit dropped for room fades out.
*/
const STEAL_FADE = 0.01

/**
How long a set preview takes to fade out when another takes its place or
it's stopped, in seconds: short, but long enough not to click.
*/
const PREVIEW_STOP = 0.02

/**
How far the volume glides toward a new setting each frame.
*/
const VOLUME_GLIDE = 0.002

/**
Seconds the pitch takes to settle after the wheel moves. Its messages come in
steps, which would be heard as steps.
*/
const BEND_SECONDS = 0.012

const POLYPHONY: Record<Sound['kind'], number> = {
  drums: 24,
  bass: 4,
  chords: 16,
  lead: 8,
}

/**
A level far below anything a player can sound (-160 dB, under the
quietest step of 24-bit audio). A track or reverb whose tail has faded
under it stops rendering until it plays again.
*/
export const SILENCE = 1e-8

/**
How often a quiet track looks whether its tails have faded, in seconds.
*/
const SETTLE_CHECK = 0.25

const lfoIncrement = (lfo: Lfo, tempo: number, sampleRate: number) => {
  const hertz =
    lfo.sync === undefined ? lfo.rate : tempo / 60 / divisionBeats(lfo.sync)
  return (hertz * CONTROL_RATE) / sampleRate
}

/**
The buffers a track adds to: the output, and the send to the reverb.
*/
export type RenderBuffers = {
  out: [Float32Array, Float32Array]
  send: [Float32Array, Float32Array]
}

/**
One of the four tracks: its voices, LFOs and effects chain. Sound changes
take effect on the next control block, so they can move while a loop
plays.
*/
export class TrackChannel {
  sound: Sound
  muted = false
  soloed = false
  /**
  Peak level of the last rendered block, for the meters.
  */
  meter = 0
  /**
  Where the pitch wheel is, in semitones: notes played with `bends` ease to
  it.
  */
  bend = 0
  private readonly synthVoices: SynthVoice[] = []
  private sampleVoices: SampleVoice[] = []
  /**
  Notes playing from a slice set.
  */
  private noteVoices: NoteVoice[] = []
  /**
  A set's preview playing on this track, and ones still fading out.
  */
  private previewVoices: SampleVoice[] = []
  /**
  Notes held down, oldest first (for mono last-note priority): the loop's,
  and those of a solo over it, which have a voice each.
  */
  private readonly noteStack: HeldNote[] = []
  private readonly soloStack: HeldNote[] = []
  /**
  Whether the last note played on a sound of one voice.
  */
  private wasMono = false

  private readonly lfo1 = new LfoUnit()
  private readonly lfo2 = new LfoUnit()
  private readonly modulation: TrackModulation & { bend: number } = {
    lfo1: 0,
    lfo2: 0,
    tone: 0,
    space: 0,
    bend: 0,
  }

  private readonly trackSums = emptySums()
  private readonly filter: [Svf, Svf]
  /**
  Whether the track filter ran last block. A bypassed filter forgets what it
  held, or turning it back on would play that out as a click.
  */
  private filterWasOn = true
  private readonly chorus: Chorus
  private readonly delay: StereoDelay
  private readonly frame: [number, number] = [0, 0]
  private dryLeft: Float32Array
  private dryRight: Float32Array
  private drumCache = new Map<PadId, Float32Array>()
  private drumKey = ''
  private voiceSeed = 1
  private smoothedVolume: number
  /**
  1 while the track is heard, gliding to 0 when it is muted, so muting
  fades rather than clicks.
  */
  private muteGain = 1
  /**
  Whether no voice sounded this block, frames rendered since one last did,
  and when to next look at the tails.
  */
  private quiet = false
  private quietFrames = 0
  private nextSettleCheck = 0
  /**
  True once nothing sounds and every tail has faded: rendering then only
  moves the LFOs and the chorus sweep on, so the track picks up where it
  would have been.
  */
  resting = false
  /**
  Whether the track may rest at all.
  */
  rests = true
  /**
  Where notes from a slice set come from.
  */
  noteSamples: NoteSamples = noNoteSamples

  /**
  Tone and space macros, 0..1 with 0.5 = neutral.
  */
  public tone: number
  public space: number

  constructor(
    sound: Sound,
    private readonly sampleRate: number,
    private readonly drumSounds: DrumSounds,
    { tone = 0.5, space = 0.5 }: { tone?: number; space?: number } = {}
  ) {
    this.tone = tone
    this.space = space
    this.sound = sound
    this.filter = [new Svf(sampleRate), new Svf(sampleRate)]
    this.chorus = new Chorus(sampleRate)
    this.delay = new StereoDelay(sampleRate)
    this.dryLeft = new Float32Array(1024)
    this.dryRight = new Float32Array(1024)
    this.smoothedVolume = sound.volume * (sound.trim ?? 1)
  }

  get kind(): Sound['kind'] {
    return this.sound.kind
  }

  /**
  Number of voices sounding, for the screen.
  */
  get voicesActive(): number {
    return this.sound.kind === 'drums'
      ? this.sampleVoices.length
      : this.synthVoices.filter((voice) => voice.active).length +
          this.noteVoices.length
  }

  /**
  The MIDI notes held now: none for drums.
  */
  get notes(): number[] {
    return this.sound.kind === 'drums'
      ? []
      : [...this.synthVoices, ...this.noteVoices]
          .filter(({ held }) => held)
          .map(({ note }) => note)
  }

  /**
  Whether notes play from a slice set rather than the synth.
  */
  get sampled(): boolean {
    return (
      this.sound.kind !== 'drums' &&
      this.sound.sampleSet !== undefined &&
      this.noteSamples.loaded?.(this.sound, this.sampleRate) !== false
    )
  }

  setSound(sound: Sound): void {
    const kindChanged = sound.kind !== this.sound.kind
    if (sound !== this.sound) {
      // Another sound, perhaps a set cut again under the same name: look
      // its pads up afresh.
      this.drumKey = ''
    }

    this.sound = sound
    if (kindChanged) {
      this.allNotesOff(true)
    }
  }

  private padSound(pad: PadId): Float32Array {
    const kit = this.sound.drumKit ?? 'Circuit'
    const key = `${kit}\u0000${JSON.stringify(this.sound.pads ?? {})}`
    if (key !== this.drumKey) {
      this.drumKey = key
      this.drumCache = new Map()
    }

    let sound = this.drumCache.get(pad)
    if (!sound) {
      sound = this.drumSounds(kit, pad, this.sound.pads?.[pad] ?? DEFAULT_TWEAK)
      this.drumCache.set(pad, sound)
    }

    return sound
  }

  /**
  Play a drum pad.
  */
  hit(pad: PadId, velocity: number): void {
    const info = PADS.find((candidate) => candidate.id === pad)
    if (!info) {
      return
    }

    const tweak = this.sound.pads?.[pad] ?? DEFAULT_TWEAK
    if (info.chokeGroup !== undefined) {
      for (const voice of this.sampleVoices) {
        if (voice.chokeGroup === info.chokeGroup) {
          voice.choke(this.sampleRate)
        }
      }
    }

    // Soft velocity curve: quiet hits still read, hard hits don't clip.
    const gain = info.level * tweak.level * (0.25 + 0.75 * velocity ** 1.4)
    const pan = Math.max(-1, Math.min(1, info.pan + tweak.pan))
    this.sampleVoices.push(
      new SampleVoice(this.padSound(pad), {
        gain,
        pan,
        chokeGroup: info.chokeGroup,
        pad,
      })
    )
    const ringing = this.sampleVoices.filter((voice) => !voice.isFading)
    if (ringing.length > POLYPHONY.drums) {
      // Too many hits at once: fade out the oldest instead of cutting it off
      // mid-wave, which clicks.
      ringing[0]!.choke(this.sampleRate, STEAL_FADE)
    }
  }

  /**
  Start a note. With `bends` it follows the pitch wheel. With `solo` it
  plays over the loop even when the sound has one voice.
  */
  noteOn(
    note: number,
    velocity: number,
    { bends = false, solo = false }: { bends?: boolean; solo?: boolean } = {}
  ): void {
    if (this.sampled) {
      this.sampleOn(note, velocity, { bends, solo })
      return
    }

    const patch = this.sound.synth
    if (!patch) {
      return
    }

    const stack = solo ? this.soloStack : this.noteStack
    const existing = stack.findIndex((held) => held.note === note)
    if (existing !== -1) {
      stack.splice(existing, 1)
    }

    stack.push({ note, velocity, bends })
    if (patch.mono) {
      const voice = this.monoVoice(solo)
      const legato = voice.held && voice.active
      voice.bends = bends
      voice.start(note, velocity, patch, legato)
      return
    }

    this.wasMono = false
    // Retrigger the same note on the voice already playing it.
    const same = this.synthVoices.find(
      (voice) => voice.note === note && voice.active
    )
    const voice = same ?? this.freeVoice()
    voice.bends = bends
    voice.start(note, velocity, patch, false)
  }

  /**
  Play a note from the slice set: the set's sound for it, at the velocity,
  cut off by the next note when the sound is mono, a solo by its own.
  */
  private sampleOn(
    note: number,
    velocity: number,
    { bends, solo }: { bends: boolean; solo: boolean }
  ): void {
    const held = heldSample(this.noteSamples, this.sound, note, this.sampleRate)
    if (held === undefined) {
      return
    }

    const patch = this.sound.synth
    const mono = patch?.mono === true
    for (const playing of this.noteVoices) {
      if (mono ? playing.solo !== solo : playing.note !== note) {
        continue
      }

      playing.held = false
      playing.voice.choke(this.sampleRate, STEAL_FADE)
    }

    const sensitivity = patch?.velocity ?? 0.5
    const gain = SAMPLE_LEVEL * (1 - sensitivity * (1 - velocity))
    this.noteVoices.push({
      note,
      voice: new SampleVoice(held.sound, {
        gain,
        pan: 0,
        pad: String(note),
        ...(held.loopFrom !== undefined && { loopFrom: held.loopFrom }),
      }),
      held: true,
      bends,
      solo,
    })
    const ringing = this.noteVoices.filter(({ voice }) => !voice.isFading)
    if (ringing.length > POLYPHONY[this.sound.kind]) {
      ringing[0]!.voice.choke(this.sampleRate, STEAL_FADE)
    }
  }

  /**
  Let go of slice-set notes: fade them out over the sound's release.
  */
  private sampleOff(which: (playing: NoteVoice) => boolean, hard = false) {
    const release = hard
      ? STEAL_FADE
      : Math.max(0.005, this.sound.synth?.ampEnv.release ?? 0.2)
    for (const playing of this.noteVoices) {
      if (!playing.held || !which(playing)) {
        continue
      }

      playing.held = false
      playing.voice.choke(this.sampleRate, release)
    }
  }

  /**
  Let go of a note. With `solo` it's a key's, which ends the loop's only if
  it was played on that voice, as while recording.
  */
  noteOff(note: number, solo = false): void {
    const patch = this.sound.synth
    const isNote = (held: { note: number }) => held.note === note
    if (this.sampled) {
      const own =
        solo &&
        this.noteVoices.some(
          (playing) => playing.held && playing.solo && isNote(playing)
        )
      this.sampleOff((playing) => isNote(playing) && playing.solo === own)
    } else {
      this.sampleOff(isNote)
    }

    const own = solo && this.soloStack.some((held) => isNote(held))
    const stack = own ? this.soloStack : this.noteStack
    const index = stack.findIndex((held) => isNote(held))
    if (index !== -1) {
      stack.splice(index, 1)
    }

    if (patch?.mono && !this.sampled) {
      const voice = this.synthVoices[own ? 1 : 0]
      if (voice?.note !== note) {
        return
      }

      const previous = stack.at(-1)
      if (previous) {
        // Fall back to the last note still held, like a mono synth.
        voice.bends = previous.bends
        voice.start(previous.note, previous.velocity, patch, true)
      } else {
        voice.release()
      }

      return
    }

    for (const voice of this.synthVoices) {
      if (voice.note === note && voice.held) {
        voice.release()
      }
    }
  }

  allNotesOff(hard = false): void {
    this.noteStack.length = 0
    this.soloStack.length = 0
    for (const voice of this.synthVoices) {
      if (hard) {
        voice.kill()
      } else {
        voice.release()
      }
    }

    if (hard) {
      for (const voice of this.sampleVoices) {
        voice.choke(this.sampleRate)
      }

      for (const { voice } of this.noteVoices) {
        voice.choke(this.sampleRate)
      }
    } else {
      this.sampleOff(() => true)
    }
  }

  /**
  Play a set's preview on this track, fading out the one before; with no
  `sound`, just fade that one out. It goes through the track's effects,
  level and mute like a note, as loud as the set's first slice plays at
  full velocity: a pad hit on drums, a note from the set on the others.
  So you hear the set as it will play once picked, and a muted track
  plays it silently.
  */
  preview(sound: Float32Array | undefined): void {
    for (const voice of this.previewVoices) {
      voice.choke(this.sampleRate, PREVIEW_STOP)
    }

    if (sound === undefined) {
      return
    }

    // The first slice of a set of hits plays on the first pad.
    const pad = this.sound.kind === 'drums' ? PADS[0] : undefined
    this.previewVoices.push(
      new SampleVoice(sound, {
        gain: pad === undefined ? SAMPLE_LEVEL : pad.level,
        pan: pad?.pan ?? 0,
        pad: 'preview',
      })
    )
  }

  /**
  Clear delay tails, for a fresh start.
  */
  clearTails(): void {
    this.delay.clear()
  }

  /**
  The voice of a sound that plays one note at a time: one for the loop, and
  one for a solo over it.
  */
  private monoVoice(solo: boolean): SynthVoice {
    while (this.synthVoices.length < 2) {
      this.synthVoices.push(new SynthVoice(this.sampleRate, this.voiceSeed++))
    }

    const voice = this.synthVoices[solo ? 1 : 0]!
    if (!this.wasMono) {
      this.wasMono = true
      // Any other voices left from poly mode fade out.
      for (const other of this.synthVoices) {
        if (other !== voice && other.active) {
          other.release()
        }
      }
    }

    return voice
  }

  private freeVoice(): SynthVoice {
    const idle = this.synthVoices.find((voice) => !voice.active)
    if (idle) {
      return idle
    }

    if (this.synthVoices.length < POLYPHONY[this.sound.kind]) {
      const voice = new SynthVoice(this.sampleRate, this.voiceSeed++)
      this.synthVoices.push(voice)
      return voice
    }

    // Steal: a released voice first, the quietest, then the oldest.
    const released = this.synthVoices.filter((voice) => !voice.held)
    const pool = released.length > 0 ? released : this.synthVoices
    let victim = pool[0]!
    for (const voice of pool) {
      if (
        released.length > 0
          ? voice.level < victim.level
          : voice.age > victim.age
      ) {
        victim = voice
      }
    }

    return victim
  }

  private ensureBuffers(frames: number) {
    if (!(this.dryLeft.length < frames)) {
      return
    }

    this.dryLeft = new Float32Array(frames)
    this.dryRight = new Float32Array(frames)
  }

  /**
  With no voice sounding and every tail faded, move on without rendering.
  */
  private restInstead(count: number, tempo: number, audible: boolean): boolean {
    this.quiet =
      this.sampleVoices.length === 0 &&
      this.noteVoices.length === 0 &&
      this.previewVoices.length === 0 &&
      this.synthVoices.every((voice) => !voice.active)
    if (!this.quiet) {
      this.resting = false
      this.quietFrames = 0
      this.nextSettleCheck = this.sampleRate * SETTLE_CHECK
      return false
    }

    if (!this.resting || !this.rests) {
      return false
    }

    this.rest(count, tempo, audible)
    return true
  }

  /**
  After a quiet stretch, rest once the delay, chorus and filter have
  nothing left to play.
  */
  private settle(count: number): void {
    this.quietFrames += count
    if (this.quietFrames < this.nextSettleCheck) {
      return
    }

    this.nextSettleCheck = this.quietFrames + this.sampleRate * SETTLE_CHECK
    this.resting =
      this.rests &&
      this.delay.peak() < SILENCE &&
      this.chorus.peak() < SILENCE &&
      this.filter[0].peak() < SILENCE &&
      this.filter[1].peak() < SILENCE
  }

  /**
  What rendering silence changes, without the audio: the LFOs, the chorus
  sweep, the volume's glide and the meter. A silent track's mute fade has
  nothing to fade, so it lands at once.
  */
  private rest(count: number, tempo: number, audible: boolean): void {
    const { sound } = this
    for (let start = 0; start < count; start += CONTROL_RATE) {
      this.stepLfos(Math.min(CONTROL_RATE, count - start), tempo)
    }

    this.chorus.advance(
      count,
      sound.effects.chorusMix,
      sound.effects.chorusRate
    )
    const target = sound.volume * (sound.trim ?? 1)
    this.smoothedVolume =
      target + (this.smoothedVolume - target) * (1 - VOLUME_GLIDE) ** count
    this.muteGain = audible ? 1 : 0
    // Nothing sounds, so the next note starts where the wheel is.
    this.modulation.bend = this.bend
    this.meter *= 0.85
  }

  private stepLfos(size: number, tempo: number): void {
    const { sound, modulation } = this
    modulation.lfo1 = this.lfo1.next(
      sound.lfo1.wave,
      (lfoIncrement(sound.lfo1, tempo, this.sampleRate) * size) / CONTROL_RATE
    )
    modulation.lfo2 = this.lfo2.next(
      sound.lfo2.wave,
      (lfoIncrement(sound.lfo2, tempo, this.sampleRate) * size) / CONTROL_RATE
    )
  }

  /**
  Ease the pitch toward where the wheel is.
  */
  private stepBend(size: number): void {
    const { modulation, bend } = this
    if (modulation.bend === bend) {
      return
    }

    const off = modulation.bend - bend
    modulation.bend =
      Math.abs(off) < 1e-3
        ? bend
        : bend + off * Math.exp(-size / (BEND_SECONDS * this.sampleRate))
  }

  /**
  Add `size` frames of every voice to the dry buffers, from `start`: the
  drum hits on a drum track, the synth voices on a synth one.
  */
  private renderVoices(start: number, size: number): void {
    const { dryLeft, dryRight, sound, modulation } = this
    if (sound.kind === 'drums') {
      for (const voice of this.sampleVoices) {
        voice.render(dryLeft, dryRight, start, size)
      }
    } else if (sound.synth) {
      for (const voice of this.synthVoices) {
        if (voice.active) {
          voice.render(
            dryLeft,
            dryRight,
            start,
            size,
            sound.synth,
            sound.matrix,
            modulation
          )
        }
      }
    }
  }

  /**
  Render `count` frames of this track and add them to the output and the
  reverb send buffers, starting at `offset`. Returns false while the track
  rests and adds nothing.
  */
  render(
    { out, send }: RenderBuffers,
    { offset, count }: { offset: number; count: number },
    tempo: number,
    audible: boolean
  ): boolean {
    if (this.restInstead(count, tempo, audible)) {
      return false
    }

    this.ensureBuffers(count)
    const { dryLeft } = this
    const { dryRight } = this
    dryLeft.fill(0, 0, count)
    dryRight.fill(0, 0, count)
    const { sound } = this
    const { effects } = sound
    let peak = 0

    for (let start = 0; start < count; start += CONTROL_RATE) {
      const size = Math.min(CONTROL_RATE, count - start)
      // Track-wide modulation, once per control block.
      const { modulation } = this
      this.stepLfos(size, tempo)
      modulation.tone = (this.tone - 0.5) * 2
      modulation.space = (this.space - 0.5) * 2
      this.stepBend(size)
      const sums = this.trackSums
      for (const key of Object.keys(sums) as Array<keyof typeof sums>) {
        sums[key] = 0
      }

      applyMatrix(sums, sound.matrix, modulation, undefined)

      this.renderVoices(start, size)

      // Notes from a slice set, which can ring on just after the track
      // goes back to its synth.
      const rate = 2 ** (modulation.bend / 12)
      for (const { voice, bends } of this.noteVoices) {
        voice.render(dryLeft, dryRight, start, size, bends ? rate : 1)
      }

      for (const voice of this.previewVoices) {
        voice.render(dryLeft, dryRight, start, size)
      }

      // Effects, per sample within the block.
      const { tone } = modulation
      const drive = Math.max(
        1,
        effects.drive + sums.drive + Math.max(0, tone) * 1.5
      )
      // On drums the tone macro is the only filter, so it tilts the track
      // filter; synth voices already have their own.
      const toneOctaves = sound.kind === 'drums' ? tone * 2.5 : 0
      const trackCutoff =
        effects.filterCutoff * 2 ** (sums.trackCutoff + toneOctaves)
      const filterOn = effects.filterMode !== 'lowpass' || trackCutoff < 19_000
      if (filterOn) {
        const resonance = effects.filterResonance
        this.filter[0].set(trackCutoff, resonance)
        this.filter[1].set(trackCutoff, resonance)
      } else if (this.filterWasOn) {
        this.filter[0].reset()
        this.filter[1].reset()
      }

      this.filterWasOn = filterOn

      const { space } = modulation
      const delayMix = Math.min(
        1,
        Math.max(
          0,
          effects.delayMix + sums.delaySend + Math.max(0, space) * 0.3
        )
      )
      const reverbSend = Math.min(
        1,
        Math.max(0, effects.reverbSend + sums.reverbSend + space * 0.35)
      )
      const delayFrames = Math.min(
        this.sampleRate * 2,
        (divisionBeats(effects.delayTime) * 60 * this.sampleRate) / tempo
      )
      const { frame } = this
      const end = start + size
      for (let index = start; index < end; index++) {
        let left = dryLeft[index]!
        let right = dryRight[index]!
        if (drive > 1.01) {
          left = saturate(left, drive)
          right = saturate(right, drive)
        }

        if (filterOn) {
          left = this.filter[0].process(left, effects.filterMode)
          right = this.filter[1].process(right, effects.filterMode)
        }

        frame[0] = left
        frame[1] = right
        this.chorus.process(
          frame,
          effects.chorusMix,
          effects.chorusRate,
          effects.chorusDepth
        )
        this.delay.process(
          frame,
          delayMix,
          delayFrames,
          effects.delayFeedback,
          effects.pingPong
        )
        this.smoothedVolume +=
          (sound.volume * (sound.trim ?? 1) - this.smoothedVolume) *
          VOLUME_GLIDE
        this.muteGain += ((audible ? 1 : 0) - this.muteGain) * VOLUME_GLIDE
        const gain = this.smoothedVolume * this.muteGain
        left = frame[0] * gain
        right = frame[1] * gain
        const target = offset + index
        out[0][target]! += left
        out[1][target]! += right
        send[0][target]! += left * reverbSend
        send[1][target]! += right * reverbSend
        const level = Math.max(Math.abs(left), Math.abs(right))
        if (level > peak) {
          peak = level
        }
      }
    }

    this.sampleVoices = this.sampleVoices.filter((voice) => !voice.done)
    this.noteVoices = this.noteVoices.filter(({ voice }) => !voice.done)
    this.previewVoices = this.previewVoices.filter((voice) => !voice.done)
    // Meters fall back slowly so a hit is visible.
    this.meter = Math.max(peak, this.meter * 0.85)
    if (this.quiet) {
      this.settle(count)
    }

    return true
  }
}
