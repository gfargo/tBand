import { BASE_OCTAVE } from '../band/layout.js'
import type { DetectedNote } from '../analysis/notes.js'
import type { DrumHit } from '../analysis/drums.js'
import type { TrackKind } from '../engine/patch.js'
import {
  chordOn,
  degreeOf,
  snapToScale,
  tonicNote,
  voiceChord,
  type Key,
  type ScaleMode,
} from '../music/theory.js'
import { BAR_TICKS, PPQ, type RecordedEvent } from '../song/song.js'
import { MAX_IMPORTED_BARS } from './from-midi.js'

/**
Longest loop a recording sets, in bars, when there's no loop yet, unless
`--bars` or the `convertBars` setting says otherwise.
*/
export const MAX_CONVERTED_BARS = 8

/**
The most bars `--bars` and the `convertBars` setting take: as many as a
MIDI file can set.
*/
export const CONVERT_BARS_LIMIT = MAX_IMPORTED_BARS

export type Placement = {
  /**
  The loop tick where the recording starts (0 = the top of the loop).
  */
  startTick: number
  tempo: number
  /**
  The loop's length in ticks, or 0 when there's no loop yet.
  */
  loopTicks: number
  /**
  Grid to snap to, in ticks (0 = no quantize).
  */
  grid: number
  /**
  Longest loop a recording sets, in bars, when there's no loop yet
  (MAX_CONVERTED_BARS unless set).
  */
  maxBars?: number
}

export type Musical = {
  key: Key
  scale: ScaleMode
  octave: number
  /**
  Snap pitches to the song's scale, or only to the nearest semitone.
  */
  snap: 'scale' | 'chromatic'
}

export type Converted = {
  events: RecordedEvent[]
  /**
  The loop length to set, when the song had no loop.
  */
  loopTicks: number
  /**
  Events that fell past the longest loop and were left out.
  */
  dropped: number
  /**
  Events from a recording longer than the loop, laid over the loop's start
  again.
  */
  folded: number
  /**
  Whether the recording ran on past the longest loop and the rest of it was
  left out unheard.
  */
  cut?: boolean
  /**
  The longest loop the recording could set, in bars, for saying where it
  was cut (MAX_CONVERTED_BARS unless set).
  */
  maxBars?: number
}

export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
What fell past the longest loop and was left out, or past the loop and was
laid over it again, as a sentence, or ''. A recording cut short at the
longest loop says so, as what was past it wasn't counted.
*/
export const leftOut = (converted: Converted, word: string): string => {
  if (converted.cut === true) {
    return `Left out the recording past ${plural(converted.maxBars ?? MAX_CONVERTED_BARS, 'bar')}.`
  }

  const bars = plural(converted.loopTicks / BAR_TICKS, 'bar')
  if (converted.dropped > 0) {
    return `Left out ${plural(converted.dropped, word)} past ${bars}.`
  }

  return converted.folded > 0
    ? `${plural(converted.folded, word)} past the loop's ${bars} went round it again.`
    : ''
}

const ticksPerSecond = (tempo: number) => (tempo * PPQ) / 60

/**
The start of a recording that can land in a song with no loop yet: the
longest loop a recording sets, from where the recording starts, and a second
more for the last note to end. What comes later is left out anyway, and
listening to it took most of the time on a long file. With a loop, all of
the recording folds onto it, so all of it stays.
*/
export const fitRecording = (
  audio: Float32Array,
  rate: number,
  placement: Placement
): Float32Array => {
  if (placement.loopTicks > 0) {
    return audio
  }

  const ticks =
    (placement.maxBars ?? MAX_CONVERTED_BARS) * BAR_TICKS - placement.startTick
  const frames = Math.ceil((ticks / ticksPerSecond(placement.tempo) + 1) * rate)
  return audio.length > frames ? audio.subarray(0, frames) : audio
}

const snapTick = (tick: number, grid: number) =>
  grid > 0 ? Math.round(tick / grid) * grid : Math.round(tick)

/**
Place timed events on the loop: snap to the grid, then wrap them into the
loop (or size a new loop to fit them).
*/
const place = (
  timed: Array<{
    start: number
    end: number
    event: Omit<RecordedEvent, 'tick' | 'length'>
  }>,
  placement: Placement,
  minLength: number
): Converted => {
  const rate = ticksPerSecond(placement.tempo)
  const ticked = timed.map(({ start, end, event }) => {
    const tick = snapTick(placement.startTick + start * rate, placement.grid)
    const length =
      minLength === 0
        ? 0
        : Math.max(minLength, snapTick((end - start) * rate, placement.grid))
    return { ...event, tick, length }
  })

  let { loopTicks } = placement
  let dropped = 0
  if (loopTicks <= 0) {
    const last = Math.max(
      0,
      ...ticked.map((event) => event.tick + Math.max(1, event.length))
    )
    const bars = Math.min(
      placement.maxBars ?? MAX_CONVERTED_BARS,
      Math.max(1, Math.ceil((last - 1) / BAR_TICKS))
    )
    loopTicks = bars * BAR_TICKS
    const kept = ticked.filter((event) => event.tick < loopTicks)
    dropped = ticked.length - kept.length
    return {
      events: kept.map((event) => ({
        ...event,
        length: Math.min(event.length, loopTicks),
      })),
      loopTicks,
      dropped,
      folded: 0,
      ...(placement.maxBars !== undefined && { maxBars: placement.maxBars }),
    }
  }

  // A recording that started partway through the loop goes round to its
  // start; one that runs longer than the loop lands on notes already placed.
  const folded = ticked.filter(
    (event) => event.tick - placement.startTick >= loopTicks
  ).length
  return {
    events: ticked.map((event) => ({
      ...event,
      tick: ((event.tick % loopTicks) + loopTicks) % loopTicks,
      length: Math.min(event.length, loopTicks),
    })),
    loopTicks,
    dropped,
    folded,
  }
}

/**
Shift a melody by whole octaves so its middle sits in the track's range.
People sing an octave or two above a bass line.
*/
export const octaveShift = (
  pitches: readonly number[],
  center: number
): number => {
  if (pitches.length === 0) {
    return 0
  }

  const sorted = pitches.toSorted((a, b) => a - b)
  const middle = sorted[Math.floor(sorted.length / 2)]!
  return Math.round((center - middle) / 12) * 12
}

/**
Sung or played notes as a bass line, a lead line, or chords (one chord per
note, built on the note's scale degree).
*/
export const notesToEvents = (
  notes: readonly DetectedNote[],
  kind: Exclude<TrackKind, 'drums'>,
  musical: Musical,
  placement: Placement
): Converted => {
  const center = tonicNote(musical.key, BASE_OCTAVE[kind] + musical.octave) + 7
  const shift = octaveShift(
    notes.map((note) => note.pitch),
    kind === 'chords' ? center - 7 : center
  )
  const snap = (pitch: number) => {
    const rounded = Math.round(pitch + shift)
    return musical.snap === 'scale'
      ? snapToScale(rounded, musical.key, musical.scale)
      : rounded
  }

  let previous: number[] | undefined
  const timed = notes.map((note) => {
    const pitch = snap(note.pitch)
    let played: number[]
    if (kind === 'chords') {
      const chord = chordOn(musical.key, degreeOf(pitch, musical.key), 'triad')
      played = voiceChord(chord, center, previous)
      previous = played
    } else {
      played = [pitch]
    }

    return {
      start: note.start,
      end: note.end,
      event: { velocity: note.velocity, notes: played, cycle: -1 },
    }
  })

  const minimum = placement.grid > 0 ? placement.grid : PPQ / 8
  return place(timed, placement, minimum)
}

/**
Drum hits as a pattern on the drum track.
*/
export const hitsToEvents = (
  hits: readonly DrumHit[],
  placement: Placement
): Converted =>
  place(
    hits.map((hit) => ({
      start: hit.time,
      end: hit.time,
      event: { velocity: hit.velocity, pad: hit.pad, cycle: -1 },
    })),
    placement,
    0
  )
