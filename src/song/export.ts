import { PADS } from '../drums/pads.js'
import { Engine } from '../engine/engine.js'
import { drumSounds } from '../sounds/drums.js'
import { encodeMidiFile, type MidiNote, type MidiTrack } from './midi.js'
import { Looper } from './looper.js'
import { PPQ, trackEvents, type Song } from './song.js'

const PROGRAMS = { bass: 38, chords: 4, lead: 80 } as const

/**
The loop as a MIDI file: drums on channel 10, the other tracks on their own
channels, `passes` times through.
*/
export const songToMidi = (song: Song, passes = 1): Uint8Array => {
  const loop = song.loopTicks
  const scale = 96 / PPQ
  const tracks: MidiTrack[] = song.tracks.map((track, index) => {
    const notes: MidiNote[] = []
    for (let pass = 0; pass < passes; pass++) {
      for (const event of trackEvents(track)) {
        const tick = Math.round((pass * loop + event.tick) * scale)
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
      channel: kind === 'drums' ? 9 : index - 1,
      notes,
      ...(kind !== 'drums' && { program: PROGRAMS[kind] }),
    }
  })
  return encodeMidiFile(tracks, song.tempo, song.name)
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
  const copy = structuredClone(song)
  copy.metronome = false
  const engine = new Engine(
    copy.tracks.map((track) => track.sound),
    sampleRate,
    drumSounds,
    copy.tempo
  )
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
  while (done < total) {
    const frames = Math.min(1024, total - done)
    if (done < stopAt && done + frames > stopAt) {
      const head = engine.render(stopAt - done)
      out.set(head, done * 2)
      done = stopAt
      looper.state = 'stopped'
      engine.cancel((event) => event.type !== 'noteOff')
      continue
    }

    out.set(engine.render(frames), done * 2)
    done += frames
  }

  // Trim the 10 ms lead so the file starts on the beat.
  return out.subarray(lead * 2)
}
