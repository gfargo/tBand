import { decodeMidi } from '@gfargo/tsoundkit/midi'

/**
A Standard MIDI File as the export tests check it: tSoundKit's `decodeMidi`,
arranged with one entry for each track chunk, empty ones too.
*/
export type ParsedNote = {
  tick: number
  note: number
  velocity: number
  duration: number
  channel: number
}

export type ParsedTrack = {
  name: string | undefined
  program: number | undefined
  /**
  Microseconds per beat, where the file sets the tempo (the first chunk).
  */
  tempo: number | undefined
  timeSignature: [number, number] | undefined
  notes: ParsedNote[]
  /**
  The tick the track's end-of-track event is on.
  */
  end: number
}

export type ParsedMidi = {
  format: number
  ticksPerBeat: number
  tracks: ParsedTrack[]
}

export const parseMidi = (bytes: Uint8Array): ParsedMidi => {
  const midi = decodeMidi(bytes)
  return {
    format: midi.format,
    ticksPerBeat: midi.ticksPerBeat,
    tracks: midi.chunks.map((chunk, index) => {
      const own = midi.tracks.filter((track) => track.chunk === index)
      return {
        name: chunk.name,
        program: own.find((track) => track.program !== undefined)?.program,
        // Files tBand writes keep the tempo and time signature in the first chunk.
        tempo:
          index === 0 && midi.tempo !== undefined
            ? Math.round(60_000_000 / midi.tempo)
            : undefined,
        timeSignature: index === 0 ? midi.timeSignature : undefined,
        notes: own.flatMap((track) =>
          track.notes.map((note) => ({ ...note, channel: track.channel }))
        ),
        end: chunk.end,
      }
    }),
  }
}
