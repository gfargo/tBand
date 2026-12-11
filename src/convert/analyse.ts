import { detectHits, type DrumHit } from '../analysis/drums.js'
import { segmentNotes, type DetectedNote } from '../analysis/notes.js'
import { trackPitch } from '../analysis/pitch.js'
import { prepare } from '../analysis/prepare.js'

export type Analysis = {
  notes: DetectedNote[]
  hits: DrumHit[]
  analysisRate: number
  seconds: number
}

const HOP = 256
const WINDOW = 1024

/**
Find notes (for bass, chords and lead) or hits (for drums) in a recording.
*/
export const analyse = (
  audio: Float32Array,
  rate: number,
  what: 'notes' | 'hits'
): Analysis => {
  const prepared = prepare(audio, rate)
  const seconds = audio.length / rate
  if (what === 'hits') {
    return {
      notes: [],
      hits: detectHits(prepared.data, prepared.rate),
      analysisRate: prepared.rate,
      seconds,
    }
  }

  const frames = trackPitch(prepared.data, prepared.rate, {
    hop: HOP,
    window: WINDOW,
  })
  return {
    notes: segmentNotes(frames, {
      hop: HOP / prepared.rate,
      lead: (WINDOW / 2 - HOP / 2) / prepared.rate,
    }),
    hits: [],
    analysisRate: prepared.rate,
    seconds,
  }
}
