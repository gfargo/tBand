import type { PitchFrame } from './pitch.js'

export type DetectedNote = {
  /**
  Seconds from the start of the recording.
  */
  start: number
  end: number
  /**
  Fractional MIDI note: the median pitch over the note.
  */
  pitch: number
  /**
  0-1, from how loud the note was compared with the loudest.
  */
  velocity: number
}

export type NoteOptions = {
  /**
  Seconds between frames.
  */
  hop: number
  /**
  Notes shorter than this are dropped, in seconds.
  */
  minLength?: number
  /**
  How far, in semitones, the pitch may move before it counts as a new note.
  */
  jump?: number
  /**
  Seconds to move every note earlier: a frame is first pitched when the
  note fills about half its window.
  */
  lead?: number
}

const MOVE_FRAMES = 3

const median = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/**
Smooth a pitch track with a short median filter, which removes one-frame
octave slips without blurring real note changes.
*/
const smooth = (frames: readonly PitchFrame[]): Array<number | undefined> =>
  frames.map((frame, index) => {
    if (frame.pitch === undefined) {
      return undefined
    }

    const around: number[] = []
    for (let offset = -2; offset <= 2; offset++) {
      const pitch = frames[index + offset]?.pitch
      if (pitch !== undefined) {
        around.push(pitch)
      }
    }

    return median(around)
  })

/**
Whether the frames that moved away from a note have stayed together (within
`jump` semitones) for long enough to be a new note.
*/
const hasSettled = (
  moved: ReadonlyArray<{ pitch: number }>,
  jump: number
): boolean =>
  moved.length >= MOVE_FRAMES &&
  Math.abs(
    Math.max(...moved.map((each) => each.pitch)) -
      Math.min(...moved.map((each) => each.pitch))
  ) <= jump

/**
Whether the level at `index` jumps up from three frames before it, as a new
note struck on the same pitch does.
*/
const jumpsUp = (
  frames: readonly PitchFrame[],
  index: number,
  gate: number
): boolean => {
  const { level } = frames[index]!
  return (
    index >= 3 &&
    level > 2.2 * (frames[index - 3]?.level ?? level) &&
    level > gate * 3
  )
}

/**
Cut a pitch track into notes: a run of pitched frames is one note until the
pitch moves by more than `jump` semitones, the sound stops, or the level
jumps again (a new note on the same pitch).
*/
export const segmentNotes = (
  frames: readonly PitchFrame[],
  { hop, minLength = 0.07, jump = 0.75, lead = 0 }: NoteOptions
): DetectedNote[] => {
  const pitches = smooth(frames)
  const loudest = Math.max(1e-6, ...frames.map((frame) => frame.level))
  const gate = loudest * 0.06
  const notes: DetectedNote[] = []
  let current:
    { start: number; pitches: number[]; peak: number; last: number } | undefined
  let gap = 0
  // Frames whose pitch moved away from the note, waiting to see if it stays.
  const moved: Array<{
    pitch: number
    start: number
    level: number
    time: number
  }> = []
  // Add frames to the note under way.
  const absorb = (items: typeof moved) => {
    if (current) {
      for (const each of items) {
        current.pitches.push(each.pitch)
        current.peak = Math.max(current.peak, each.level)
        current.last = each.time
      }
    }
  }

  const keepMoved = () => {
    absorb(moved)
    moved.length = 0
  }

  const finish = (end: number) => {
    if (
      current &&
      end - current.start >= minLength &&
      current.pitches.length > 0
    ) {
      // Skip the attack, where the pitch is least settled.
      const settled =
        current.pitches.length > 4 ? current.pitches.slice(2) : current.pitches
      notes.push({
        start: current.start,
        end,
        pitch: median(settled),
        velocity: Math.min(1, 0.3 + 0.7 * Math.sqrt(current.peak / loudest)),
      })
    }

    current = undefined
  }

  for (const [index, frame] of frames.entries()) {
    const pitch = pitches[index]
    const voiced = pitch !== undefined && frame.level > gate
    const frameStart = Math.max(0, frame.time - hop / 2 - lead)
    if (!voiced) {
      keepMoved()
      gap++
      // Allow a couple of frames of dropout inside a note.
      if (current && gap > 2) {
        finish(frames[index - gap + 1]?.time ?? frame.time)
      }

      continue
    }

    gap = 0
    const reattack = current !== undefined && jumpsUp(frames, index, gate)
    // A real voice wavers, so the pitch has to stay away for a few frames
    // before it counts as a new note.
    if (current && Math.abs(pitch - median(current.pitches.slice(-8))) > jump) {
      moved.push({
        pitch,
        start: frameStart,
        level: frame.level,
        time: frame.time,
      })
      const settledAway = hasSettled(moved, jump)
      // Too few frames to say yet (they can't have settled either).
      if (moved.length < MOVE_FRAMES) {
        continue
      }

      const first = moved[0]!
      const run = [...moved]
      moved.length = 0
      if (settledAway) {
        finish(first.start)
        current = {
          start: first.start,
          pitches: run.map((each) => each.pitch),
          peak: Math.max(...run.map((each) => each.level)),
          last: frame.time,
        }
      } else {
        absorb(run)
      }

      continue
    }

    keepMoved()
    if (current && reattack) {
      finish(frameStart)
    }

    if (current) {
      current.pitches.push(pitch)
      current.peak = Math.max(current.peak, frame.level)
      current.last = frame.time
    } else {
      current = {
        start: frameStart,
        pitches: [pitch],
        peak: frame.level,
        last: frame.time,
      }
    }
  }

  keepMoved()
  if (current) {
    finish(current.last + hop / 2)
  }

  return notes
}
