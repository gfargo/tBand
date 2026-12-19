import { decodeMidi } from '@gfargo/tsoundkit/midi'

/**
Reads Standard MIDI Files: the notes, the tempo and time signature, track
names, and where the file ends. Enough to bring a loop from tPiano, tDrums,
tBass or a DAW onto a track. tSoundKit's `decodeMidi` does the reading,
including its limits on file size and note count; this puts the result in the
shape the converter uses.
*/

/**
One note from the file, its times in the file's own ticks.
*/
export type MidiFileNote = {
  tick: number
  note: number
  /**
  1 to 127.
  */
  velocity: number
  /**
  How long it's held, in ticks: at least 1.
  */
  duration: number
  /**
  0 to 15 (9 is General MIDI drums, channel 10 to a player).
  */
  channel: number
  /**
  The track chunk it came from, counted from 0.
  */
  track: number
}

export type MidiFile = {
  format: number
  ticksPerBeat: number
  /**
  The first tempo the file sets, in beats per minute.
  */
  tempo: number | undefined
  /**
  Beats per bar and the beat's note value, where the file says.
  */
  timeSignature: [number, number] | undefined
  /**
  Each track chunk's name, where it has one.
  */
  trackNames: Array<string | undefined>
  notes: MidiFileNote[]
  /**
  The tick the file ends on: its last end-of-track event or note end.
  */
  end: number
}

/**
Read a Standard MIDI File. Throws an error that says, in plain words, why a
file can't be read, or why it is too big.
*/
export const readMidi = (bytes: Uint8Array): MidiFile => {
  const decoded = decodeMidi(bytes)

  return {
    format: decoded.format,
    ticksPerBeat: decoded.ticksPerBeat,
    tempo: decoded.tempo,
    timeSignature: decoded.timeSignature,
    trackNames: decoded.chunks.map((chunk) => chunk.name),
    notes: decoded.tracks
      .flatMap((track) =>
        track.notes.map((note) => ({
          ...note,
          channel: track.channel,
          track: track.chunk,
        }))
      )
      .toSorted((a, b) =>
        a.tick === b.tick ? a.note - b.note : a.tick - b.tick
      ),
    end: decoded.end,
  }
}
