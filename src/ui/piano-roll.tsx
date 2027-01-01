import React from 'react'
import {
  layoutRoll,
  PianoRoll as Roll,
  rollHeight as kitRollHeight,
  rollRows as kitRollRows,
  type RollCell,
  type RollLayout,
  type RollLook,
  type RollNote,
  type RollRow,
} from '@gfargo/tsoundkit/piano-roll'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import { PADS } from '../drums/pads.js'
import { noteName, scaleSteps, usesFlats, type Key } from '../music/theory.js'
import type { RecordedEvent } from '../song/song.js'

export {
  rowRuns,
  type RollNote,
  type RollRow,
} from '@gfargo/tsoundkit/piano-roll'

/**
What the roll's rows stand for: notes, named for the song's key, or the
drum pads.
*/
export type RollKind = { kind: 'notes'; key: Key } | { kind: 'drums' }

export type PianoRollProps = {
  readonly notes: readonly RollNote[]
  readonly rows: RollKind
  /**
  Loop length in ticks, whole bars, or 0 before there is a loop.
  */
  readonly loopTicks: number
  /**
  Where the loop is, 0-1, or undefined when it isn't playing.
  */
  readonly position: number | undefined
  /**
  Recording on this pass: the playhead shows red.
  */
  readonly recording?: boolean
  /**
  The snap grid: its lines show between the beats.
  */
  readonly quantize?: Quantize
  /**
  Rows being held on the keys right now: their names light up.
  */
  readonly held?: ReadonlySet<number>
  /**
  The track's colour, for its notes and the names of held notes.
  */
  readonly color?: string
  /**
  Columns to draw in.
  */
  readonly width: number
  /**
  Rows to draw in, the bar numbers included.
  */
  readonly height: number
  /**
  A line for an empty roll, such as how to record a loop.
  */
  readonly hint?: string
}

/**
Columns for a row's name, such as "C#4+ " or "Snare".
*/
export const ROLL_LABEL_WIDTH = 6

const EPSILON = 1e-9
const MIDI = { lowest: 0, highest: 127 }

/**
Short names for the pads, to fit a row's name.
*/
const PAD_LABEL: Record<string, string> = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  rim: 'Rim',
  closedHat: 'Hat',
  openHat: 'OpHat',
  lowTom: 'LoTom',
  midTom: 'MdTom',
  highTom: 'HiTom',
  crash: 'Crash',
  ride: 'Ride',
  cowbell: 'Bell',
}

const padRow = new Map(PADS.map((pad, index) => [pad.id, index]))

/**
The notes of a track's layers as the roll draws them: each note of a chord
on its own row, and drum hits on their pad's row. The newest layer is the
one Delete takes back; those `picked` are being edited; muted layers are left out, as they don't play.
*/
export const rollNotes = (
  layers: ReadonlyArray<{
    events: readonly RecordedEvent[]
    muted?: boolean
  }>,
  accentAbove: number,
  picked?: ReadonlySet<RecordedEvent>
): RollNote[] => {
  const notes: RollNote[] = []
  for (const [index, layer] of layers.entries()) {
    if (layer.muted) {
      continue
    }

    const newest = index === layers.length - 1
    for (const event of layer.events) {
      const accent = event.velocity > accentAbove + EPSILON
      const rows =
        event.pad === undefined
          ? (event.notes ?? [])
          : [padRow.get(event.pad) ?? 0]
      for (const row of rows) {
        notes.push({
          row,
          tick: event.tick,
          length: event.length,
          accent,
          newest,
          ...(picked?.has(event) && { picked: true }),
        })
      }
    }
  }

  return notes
}

const spanOf = (kind: RollKind['kind']) => (kind === 'notes' ? MIDI : undefined)

/**
The rows for `notes` in at most `rows` rows, highest first. Notes get every
note from a semitone below the lowest to one above the highest where they
fit, then only the notes the loop uses, then neighbouring notes sharing a
row. Drums get a row for each pad the loop uses, the kick at the bottom.
*/
export const rollRows = (
  notes: ReadonlyArray<Pick<RollNote, 'row'>>,
  kind: RollKind['kind'],
  rows: number
): RollRow[] => kitRollRows(notes, rows, spanOf(kind))

/**
Rows a roll of `notes` needs, its bar numbers included, in at most `most`
rows. An empty roll takes `empty` rows.
*/
export const rollHeight = (
  notes: ReadonlyArray<Pick<RollNote, 'row'>>,
  kind: RollKind['kind'],
  most: number,
  empty: number
): number => kitRollHeight(notes, most, empty, spanOf(kind))

/**
A row's name: its note or pad, with + when higher ones share the row.
*/
export const rowLabel = (row: RollRow, kind: RollKind): string => {
  const more = row.high > row.low ? '+' : ''
  if (kind.kind === 'drums') {
    const name = PAD_LABEL[PADS[row.low]?.id ?? ''] ?? '?'
    return `${name.slice(0, ROLL_LABEL_WIDTH - 1 - more.length)}${more}`
  }

  return `${noteName(row.low, usesFlats(kind.key))}${more}`
}

/**
Whether a note is in the song's key (its major or minor scale).
*/
const inKey = (note: number, key: Key): boolean =>
  scaleSteps(key.mode, 'diatonic').includes(
    (((note - key.root) % 12) + 12) % 12
  )

/**
The roll as tBand draws it: the track's colour, older layers dimmed, the playhead only
along the bar numbers (so the rows below change only as notes start and
stop sounding), drum hits lit for a cell, and a hint cut to fit.
*/
const LOOK: RollLook = {
  labelWidth: ROLL_LABEL_WIDTH,
  dimOlder: true,
  lightShortNotes: true,
  cutHint: true,
}

const layout = ({
  rows: kind,
  color = 'cyan',
  ...props
}: PianoRollProps): RollLayout => ({
  ...LOOK,
  ...props,
  noteColor: color,
  heldColor: color,
  span: spanOf(kind.kind),
  label: (row) => rowLabel(row, kind),
  // Notes outside the key are dimmed.
  labelDim: (row) =>
    kind.kind === 'notes' && row.low === row.high && !inKey(row.low, kind.key),
})

/**
Builds the roll as rows of styled cells, the bar numbers first. Exported for
tests.
*/
export const layoutPianoRoll = (props: PianoRollProps): RollCell[][] =>
  layoutRoll(layout(props))

/**
The selected track's loop on a time grid, a row per note (or drum pad),
drawn by tSoundKit's roll: bar numbers along the top, `│` at each bar, `┊`
at each beat and `·` on the snap grid, ● and ━ for the newest layer, • and
─ for older ones, ◆ or ♦ for an accent. The playhead is ▼ over the bar
numbers, red while recording.
*/
export default function PianoRoll(props: PianoRollProps) {
  return <Roll {...layout(props)} />
}
