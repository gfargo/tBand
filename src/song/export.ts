import { performance } from 'node:perf_hooks'
import {
  DRUM_CHANNEL,
  encodeMidi,
  type MidiNote,
  type MidiTrack,
} from '@gfargo/tsoundkit/midi'
import { runSlices, type SliceWork } from '@gfargo/tsoundkit/wav-export'
import { PADS } from '../drums/pads.js'
import { Engine } from '../engine/engine.js'
import { drumSounds } from '../sounds/drums.js'
import { noteSamples } from '../sounds/sets.js'
import { Looper } from './looper.js'
import { heardEvents, isAudible, PPQ, swingTick, type Song } from './song.js'

const PROGRAMS = { bass: 38, chords: 4, lead: 80 } as const

/**
The loop as a MIDI file: a tempo track, then one track per part, with drums
on channel 10 and the other tracks on their own channels, `passes` times
through. The file is as long as the loop, so a sequencer loops it in time
even when the last bar is quiet. Muted tracks and layers, and the other
tracks while one is soloed, are left out, as they are from the WAV.
*/
export const songToMidi = (song: Song, passes = 1): Uint8Array => {
  const loop = song.loopTicks
  const scale = 96 / PPQ
  const tracks: MidiTrack[] = song.tracks.map((track, index) => {
    const notes: MidiNote[] = []
    for (let pass = 0; pass < passes; pass++) {
      for (const event of heardEvents(track)) {
        const tick = Math.round(
          (pass * loop + swingTick(event.tick, song.swing)) * scale
        )
        const velocity = Math.round(event.velocity * 127)
        if (event.pad === undefined) {
          for (const note of event.notes ?? []) {
            notes.push({
              tick,
              note,
              velocity,
              duration: Math.max(1, Math.round(event.length * scale)),
            })
          }
        } else {
          const midi = PADS.find((pad) => pad.id === event.pad)?.midi ?? 36
          notes.push({ tick, note: midi, velocity, duration: 12 })
        }
      }
    }

    const { kind } = track.sound
    return {
      name: `${kind[0]!.toUpperCase()}${kind.slice(1)} (${track.sound.name})`,
      channel: kind === 'drums' ? DRUM_CHANNEL : index - 1,
      notes,
      ...(kind !== 'drums' && { program: PROGRAMS[kind] }),
    }
  })
  const audible = tracks.filter((_, index) =>
    isAudible(song, song.tracks[index]!)
  )
  return encodeMidi(audible, {
    tempo: song.tempo,
    name: song.name,
    end: Math.round(loop * passes * scale),
    // A tempo track and a track per part, even with only one part audible.
    format: 1,
  })
}

/**
Renders the loop a block at a time, so a caller can stop between blocks and
let the rest of the app run.
*/
export type Bouncer = {
  /**
  Frames rendered so far, and in all.
  */
  readonly done: number
  readonly total: number
  /**
  Render up to `frames` more frames. Returns true once the bounce is done.
  */
  step(frames: number): boolean
  /**
  The finished audio, interleaved stereo, without the lead.
  */
  result(): Float32Array
}

/**
Set up a render of the loop, `passes` times through plus a second of tail for
the delays and reverb.
*/
export const createBouncer = (
  song: Song,
  sampleRate: number,
  passes = 2
): Bouncer => {
  const copy = structuredClone(song)
  copy.metronome = false
  const engine = new Engine(
    copy.tracks.map((track) => track.sound),
    sampleRate,
    drumSounds,
    copy.tempo
  )
  engine.playSetsFrom(noteSamples)
  for (const [index, track] of copy.tracks.entries()) {
    const channel = engine.tracks[index]!
    channel.muted = track.muted
    channel.soloed = track.soloed
    channel.tone = track.tone
    channel.space = track.space
  }

  const looper = new Looper(copy, engine, sampleRate)
  looper.play()
  const lead = Math.round(sampleRate * 0.01)
  const loopFrames = Math.round(copy.loopTicks * looper.framesPerTick)
  const total = lead + loopFrames * passes + sampleRate
  const out = new Float32Array(total * 2)
  let done = 0
  // Stop the loop from starting another pass in the tail.
  const stopAt = lead + loopFrames * passes

  /**
  Render one block, no further than `limit`. Returns the new frame count.
  */
  const renderBlock = (from: number, limit: number): number => {
    const frames = Math.min(1024, limit - from)
    if (from < stopAt && from + frames > stopAt) {
      out.set(engine.render(stopAt - from), from * 2)
      looper.state = 'stopped'
      engine.cancel((event) => event.type !== 'noteOff')
      return stopAt
    }

    out.set(engine.render(frames), from * 2)
    return from + frames
  }

  return {
    get done() {
      return done
    },
    total,
    step(frames) {
      const until = Math.min(total, done + frames)
      // Whole blocks only, so the sound doesn't depend on the slice sizes.
      while (done < until) {
        done = renderBlock(done, total)
      }

      return done >= total
    },
    // Trim the 10 ms lead, and the limiter's look-ahead, so the file starts
    // on the beat.
    result: () => out.subarray((lead + engine.latency) * 2),
  }
}

/**
Render the loop to audio, `passes` times through plus a second of tail for
the delays and reverb. Interleaved stereo.
*/
export const bounceSong = (
  song: Song,
  sampleRate: number,
  passes = 2
): Float32Array => {
  const bouncer = createBouncer(song, sampleRate, passes)
  bouncer.step(bouncer.total)
  return bouncer.result()
}

/**
How long the bounce plays, in seconds: the loop `passes` times through and
the second of tail. Known before anything is rendered, so a bounce that is
too long can be refused first.
*/
export const bounceSeconds = (song: Song, passes = 2): number =>
  (song.loopTicks * 60 * passes) / (song.tempo * PPQ) + 1.01

/**
The same render, a slice at a time, as slice work for `exportWav`: it
yields how far it has got between slices, sized to take about `sliceMs`
each.

@yields How far it has got, from 0 to 1.
*/
export function* bounceSlices(
  song: Song,
  sampleRate: number,
  { passes = 2, sliceMs = 15 }: { passes?: number; sliceMs?: number } = {}
): SliceWork<Float32Array> {
  const bouncer = createBouncer(song, sampleRate, passes)
  // Start small, then size slices to take about `sliceMs` each.
  let frames = 4096
  let started = performance.now()
  while (!bouncer.step(frames)) {
    const took = Math.max(0.1, performance.now() - started)
    frames = Math.max(1024, Math.round((frames * sliceMs) / took))
    yield bouncer.done / bouncer.total
    started = performance.now()
  }

  return bouncer.result()
}

/**
The same render, giving the event loop a turn between slices so sound and
the screen keep going. `onProgress` gets 0 to 1.
*/
export const bounceSongInSlices = async (
  song: Song,
  sampleRate: number,
  {
    passes = 2,
    onProgress,
    sliceMs = 15,
  }: {
    passes?: number
    onProgress?: (fraction: number) => void
    sliceMs?: number
  } = {}
): Promise<Float32Array> =>
  runSlices(bounceSlices(song, sampleRate, { passes, sliceMs }), {
    onProgress,
  })
