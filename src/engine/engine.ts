import { clickSounds } from '@gfargo/tsoundkit/click'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import { SYNTH_RATE } from '../drums/synth.js'
import type { PadId } from '../drums/pads.js'
import type { Sound } from './patch.js'
import {
  SILENCE,
  TrackChannel,
  type DrumSounds,
  type NoteSamples,
} from './track.js'
import { MasterBus, Reverb } from './units.js'
import { SampleVoice } from './voice.js'

export type EngineEvent =
  | { type: 'noteOn'; track: number; note: number; velocity: number }
  | { type: 'noteOff'; track: number; note: number }
  | { type: 'hit'; track: number; pad: PadId; velocity: number }
  | { type: 'click'; accent: boolean }
  | { type: 'allOff'; track?: number; hard?: boolean }
  /**
  Play a set's preview straight to the mix, fading out the one before; with
  no `sound`, just fade that one out.
  */
  | { type: 'preview'; sound?: Float32Array; gain?: number }

/**
How long a set preview takes to fade out when another takes its place or
it's stopped, in seconds: short, but long enough not to click.
*/
const PREVIEW_STOP = 0.02

type Scheduled = { frame: number; order: number; event: EngineEvent }

/**
Called before each rendered block, so a sequencer can schedule the events
that fall inside it. Frames are absolute engine frames.
*/
export type BlockListener = (from: number, to: number) => void

/**
The whole instrument: four tracks, a shared reverb, a metronome and the
master bus. Everything runs on the engine's own frame counter, so events
land on exact samples.
*/
export class Engine {
  readonly tracks: TrackChannel[]
  /**
  The next frame `render` will produce.
  */
  frame = 0
  masterVolume = 0.9
  metronomeVolume = 0.6
  onBlock?: BlockListener
  private queue: Scheduled[] = []
  private order = 0
  private readonly reverb: Reverb
  private readonly master: MasterBus
  private readonly limiter: Limiter
  /**
  The limiter's deepest gain over the last render, 1 = none.
  */
  private limiting = 1
  // The click tPiano and tDrums play too.
  private readonly clicks = clickSounds(SYNTH_RATE)
  private clickVoices: SampleVoice[] = []
  /**
  The set preview playing, and ones still fading out.
  */
  private previewVoices: SampleVoice[] = []
  private out: [Float32Array, Float32Array]
  private send: [Float32Array, Float32Array]
  private readonly frameBuffer: [number, number] = [0, 0]
  /**
  Whether anything was added to the mix this block, frames since the mix
  was last silent, when to next look at the reverb, and whether the reverb
  has faded so the mix can be skipped.
  */
  private mixed = false
  private quietFrames = 0
  private nextSettleCheck = 0
  private resting = false
  private canRest = true

  constructor(
    sounds: readonly Sound[],
    readonly sampleRate: number,
    drumSounds: DrumSounds,
    public tempo = 100
  ) {
    this.tracks = sounds.map(
      (sound) => new TrackChannel(sound, sampleRate, drumSounds)
    )
    this.reverb = new Reverb(sampleRate)
    this.master = new MasterBus(sampleRate)
    this.limiter = new Limiter({ sampleRate })
    this.out = [new Float32Array(2048), new Float32Array(2048)]
    this.send = [new Float32Array(2048), new Float32Array(2048)]
  }

  /**
  Have bass, chords and lead find the notes of slice sets in `source`.
  */
  playSetsFrom(source: NoteSamples): void {
    for (const track of this.tracks) {
      track.noteSamples = source
    }
  }

  /**
  Whether silent tracks, and the reverb once it has faded, skip their work.
  Off, every frame is mixed in full, to compare against.
  */
  get rests(): boolean {
    return this.canRest
  }

  set rests(value: boolean) {
    this.canRest = value
    this.resting &&= value
    for (const track of this.tracks) {
      track.rests = value
    }
  }

  /**
  How hard the master bus and limiter are working, 1 = not at all.
  */
  get gainReduction(): number {
    return this.master.reduction * this.limiting
  }

  /**
  How many frames the limiter holds audio back to see peaks coming: a frame
  `render` mixes comes out this much later.
  */
  get latency(): number {
    return this.limiter.latency
  }

  schedule(frame: number, event: EngineEvent): void {
    const entry = {
      frame: Math.max(frame, this.frame),
      order: this.order++,
      event,
    }
    // Keep the queue sorted; it is short, so a linear insert is fine.
    let index = this.queue.length
    while (index > 0 && this.queue[index - 1]!.frame > entry.frame) {
      index--
    }

    this.queue.splice(index, 0, entry)
  }

  /**
  Play an event as soon as possible.
  */
  now(event: EngineEvent): void {
    this.schedule(this.frame, event)
  }

  /**
  Drop scheduled events, for example when the loop stops or restarts. Note
  offs are kept so nothing hangs.
  */
  cancel(predicate: (event: EngineEvent) => boolean = () => true): void {
    this.queue = this.queue.filter(
      (entry) => entry.event.type === 'noteOff' || !predicate(entry.event)
    )
  }

  get pending(): number {
    return this.queue.length
  }

  private apply(event: EngineEvent): void {
    switch (event.type) {
      case 'noteOn': {
        this.tracks[event.track]?.noteOn(event.note, event.velocity)
        break
      }

      case 'noteOff': {
        this.tracks[event.track]?.noteOff(event.note)
        break
      }

      case 'hit': {
        this.tracks[event.track]?.hit(event.pad, event.velocity)
        break
      }

      case 'click': {
        const sound = event.accent ? this.clicks.high : this.clicks.low
        this.clickVoices.push(
          new SampleVoice(sound, this.metronomeVolume, 0, undefined, 'click')
        )
        break
      }

      case 'preview': {
        for (const voice of this.previewVoices) {
          voice.choke(this.sampleRate, PREVIEW_STOP)
        }

        if (event.sound !== undefined) {
          this.previewVoices.push(
            new SampleVoice(
              event.sound,
              event.gain ?? 1,
              0,
              undefined,
              'preview'
            )
          )
        }

        break
      }

      case 'allOff': {
        if (event.track === undefined) {
          for (const voice of this.previewVoices) {
            voice.choke(this.sampleRate, PREVIEW_STOP)
          }
        }

        const targets =
          event.track === undefined
            ? this.tracks
            : [this.tracks[event.track]].filter(Boolean)
        for (const track of targets) {
          track!.allNotesOff(event.hard)
        }

        break
      }
    }
  }

  private renderSegment(offset: number, count: number): void {
    if (count <= 0) {
      return
    }

    const anySolo = this.tracks.some((track) => track.soloed)
    for (const track of this.tracks) {
      const audible = !track.muted && (!anySolo || track.soloed)
      if (
        track.render(this.out, this.send, offset, count, this.tempo, audible)
      ) {
        this.mixed = true
      }
    }

    const [left, right] = this.out
    for (const voice of this.clickVoices) {
      voice.render(left, right, offset, count)
      this.mixed = true
    }

    for (const voice of this.previewVoices) {
      voice.render(left, right, offset, count)
      this.mixed = true
    }
  }

  /**
  With every track resting, check now and then whether the reverb has
  faded too; until something plays, the mix is then silence.
  */
  private settle(frames: number): void {
    if (this.mixed) {
      this.resting = false
      this.quietFrames = 0
      this.nextSettleCheck = 0
      return
    }

    this.quietFrames += frames
    if (this.resting || this.quietFrames < this.nextSettleCheck) {
      return
    }

    this.nextSettleCheck = this.quietFrames + this.sampleRate / 4
    this.resting = this.canRest && this.reverb.peak() < SILENCE
  }

  /**
  Run the tracks and the reverb through the master bus into `output`.
  */
  private mix(output: Float32Array, frames: number): void {
    const [left, right] = this.out
    const [sendLeft, sendRight] = this.send
    const buffer = this.frameBuffer
    const gain = this.masterVolume
    for (let index = 0; index < frames; index++) {
      buffer[0] = sendLeft[index]!
      buffer[1] = sendRight[index]!
      this.reverb.process(buffer)
      buffer[0] = (left[index]! + buffer[0]) * gain
      buffer[1] = (right[index]! + buffer[1]) * gain
      this.master.process(buffer)
      output[index * 2] = buffer[0]
      output[index * 2 + 1] = buffer[1]
    }
  }

  /**
  Render the next `frames` frames as interleaved stereo, -1..1.
  */
  render(frames: number): Float32Array {
    const from = this.frame
    const to = from + frames
    this.onBlock?.(from, to)
    if (this.out[0].length < frames) {
      this.out = [new Float32Array(frames), new Float32Array(frames)]
      this.send = [new Float32Array(frames), new Float32Array(frames)]
    }

    const [left, right] = this.out
    const [sendLeft, sendRight] = this.send
    left.fill(0, 0, frames)
    right.fill(0, 0, frames)
    sendLeft.fill(0, 0, frames)
    sendRight.fill(0, 0, frames)

    this.mixed = false
    let cursor = from
    while (this.queue.length > 0 && this.queue[0]!.frame < to) {
      const { frame, event } = this.queue.shift()!
      this.renderSegment(cursor - from, frame - cursor)
      cursor = Math.max(cursor, frame)
      this.apply(event)
    }

    this.renderSegment(cursor - from, to - cursor)
    this.clickVoices = this.clickVoices.filter((voice) => !voice.done)
    this.previewVoices = this.previewVoices.filter((voice) => !voice.done)

    this.settle(frames)
    const output = new Float32Array(frames * 2)
    if (this.resting) {
      this.master.rest(frames)
    } else {
      this.mix(output, frames)
    }

    this.limiter.process(output)
    this.limiting = this.limiter.takeReduction()
    this.frame = to
    return output
  }
}
