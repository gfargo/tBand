import React, { memo } from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PADS } from '../drums/pads.js'
import { noteName, scaleSteps, usesFlats, type Key } from '../music/theory.js'
import {
  BAR_TICKS,
  PPQ,
  quantizeTicks,
  type Quantize,
  type RecordedEvent,
} from '../song/song.js'
import { ink } from './theme.js'

/**
A note as the roll draws it: its row (a MIDI note, or a drum pad's place in
the kit), where it starts, how long it is, whether it is in the newest
layer, and whether it was played with an accent (it starts with a diamond).
*/
export type RollNote = {
  row: number
  tick: number
  length: number
  accent: boolean
  newest: boolean
}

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
  The track's colour, for the names of held notes.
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

type Cell = {
  char: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
}

/**
A row of the roll: the notes or pads from `low` to `high`, one unless the
roll is too short for every one the loop uses.
*/
export type RollRow = { low: number; high: number }

/**
Columns for a row's name, such as "C#4+ " or "Snare".
*/
export const ROLL_LABEL_WIDTH = 6
/**
Cells per bar to try, finest first, each a whole number of cells per beat
from 4 down.
*/
const CELLS_PER_BAR = [64, 48, 32, 24, 16, 12, 8, 4, 2, 1]

const NEWEST_START = '●'
const NEWEST_HOLD = '━'
const OLDER_START = '•'
const NEWEST_ACCENT = '◆'
const OLDER_ACCENT = '♦'
const OLDER_HOLD = '─'
const BAR = '│'
const BEAT = '┊'
const SNAP = '·'
const PLAYHEAD_MARK = '▼'

const EPSILON = 1e-9
const LOWEST = 0
const HIGHEST = 127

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
one Delete takes back; muted layers are left out, as they don't play.
*/
export const rollNotes = (
  layers: ReadonlyArray<{
    events: readonly RecordedEvent[]
    muted?: boolean
  }>,
  accentAbove: number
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
        })
      }
    }
  }

  return notes
}

/**
Cells per bar for `bars` bars in `columns` columns: the finest that fits and,
with a snap grid of `lines` lines a bar, lines up with it, so notes on the
grid sit evenly apart. Undefined when not even one cell a bar fits.
*/
const cellsPerBar = (
  bars: number,
  columns: number,
  lines: number
): number | undefined => {
  const fitting = CELLS_PER_BAR.filter((cells) => bars * cells <= columns)
  return (
    fitting.find(
      (cells) => lines === 0 || cells % lines === 0 || lines % cells === 0
    ) ?? fitting[0]
  )
}

/**
Neighbouring values sharing rows, so `values` (highest first) fit `rows`.
*/
const groupRows = (values: readonly number[], rows: number): RollRow[] => {
  const count = Math.min(rows, values.length)
  const groups: RollRow[] = []
  for (let index = 0; index < count; index++) {
    const from = Math.round((index * values.length) / count)
    const to = Math.round(((index + 1) * values.length) / count)
    const group = values.slice(from, to)
    groups.push({ low: group.at(-1)!, high: group[0]! })
  }

  return groups
}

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
): RollRow[] => {
  if (notes.length === 0 || rows < 1) {
    return []
  }

  const values = [...new Set(notes.map((note) => note.row))].toSorted(
    (a, b) => b - a
  )
  if (kind === 'notes') {
    const highest = values[0]!
    const lowest = values.at(-1)!
    for (const room of [1, 0]) {
      const top = Math.min(HIGHEST, highest + room)
      const bottom = Math.max(LOWEST, lowest - room)
      if (top - bottom + 1 <= rows) {
        return Array.from({ length: top - bottom + 1 }, (_, index) => ({
          low: top - index,
          high: top - index,
        }))
      }
    }
  }

  return groupRows(values, rows)
}

/**
Rows a roll of `notes` needs, its bar numbers included, in at most `most`
rows. An empty roll takes `empty` rows.
*/
export const rollHeight = (
  notes: ReadonlyArray<Pick<RollNote, 'row'>>,
  kind: RollKind['kind'],
  most: number,
  empty: number
): number =>
  notes.length === 0
    ? Math.min(most, empty)
    : Math.min(most, 1 + rollRows(notes, kind, most - 1).length)

/**
Whether a line every `step` ticks falls in the cell from `start` to `end`.
*/
const lineIn = (start: number, end: number, step: number): boolean =>
  Math.ceil(start / step - EPSILON) * step < end - EPSILON

/**
What an empty cell shows: a bar line, a beat line, a snap line or nothing.
*/
const gridCell = (cell: number, ticksPerCell: number, snap: number): Cell => {
  const start = cell * ticksPerCell
  const end = start + ticksPerCell
  const line: Cell = { char: ' ', dim: true }
  if (lineIn(start, end, BAR_TICKS)) {
    return { ...line, char: BAR }
  }

  // Beat and snap lines show only when they don't fill every cell.
  if (PPQ >= 2 * ticksPerCell - EPSILON && lineIn(start, end, PPQ)) {
    return { ...line, char: BEAT }
  }

  if (
    snap > 0 &&
    snap < PPQ &&
    snap >= 2 * ticksPerCell - EPSILON &&
    lineIn(start, end, snap)
  ) {
    return { ...line, char: SNAP }
  }

  return line
}

/**
How strongly a cell is drawn: 1 an older note held, 2 a newest-layer note
held, 3 an older note starting, 4 an older accent starting, 5 a newest-layer
note starting, 6 a newest-layer accent starting. A start shows over a held
note, an accent over a plain start, and the newest layer over older ones.
*/
const strength = (start: boolean, newest: boolean, accent: boolean): number =>
  start ? 3 + (newest ? 2 : 0) + (accent ? 1 : 0) : newest ? 2 : 1

const startChar = (newest: boolean, accent: boolean): string => {
  if (newest) {
    return accent ? NEWEST_ACCENT : NEWEST_START
  }

  return accent ? OLDER_ACCENT : OLDER_START
}

const noteCell = (mark: number, lit: boolean, color: string): Cell => {
  const newest = mark === 2 || mark >= 5
  const start = mark >= 3
  const accent = mark === 4 || mark === 6
  const char = start
    ? startChar(newest, accent)
    : newest
      ? NEWEST_HOLD
      : OLDER_HOLD
  return {
    char,
    color,
    bold: newest || lit,
    dim: !newest && !lit,
    inverse: lit,
  }
}

/**
Which cells a note covers, from its start, wrapping round the loop's end.
*/
const noteCells = (
  note: RollNote,
  loopTicks: number,
  cells: number,
  ticksPerCell: number
): number[] => {
  const first = Math.min(cells - 1, Math.floor(note.tick / ticksPerCell))
  const end = Math.ceil(
    (note.tick + Math.min(note.length, loopTicks)) / ticksPerCell - EPSILON
  )
  const count = Math.min(cells, Math.max(1, end - first))
  return Array.from({ length: count }, (_, index) => (first + index) % cells)
}

/**
Whether the loop is playing `note` at `tick`. A drum hit, which has no
length, counts for one cell.
*/
const sounding = (
  note: RollNote,
  tick: number,
  loopTicks: number,
  ticksPerCell: number
): boolean => {
  const since = (((tick - note.tick) % loopTicks) + loopTicks) % loopTicks
  return since < Math.min(Math.max(note.length, ticksPerCell), loopTicks)
}

/**
How the loop spreads over the roll's columns.
*/
type Grid = {
  loopTicks: number
  bars: number
  cells: number
  ticksPerCell: number
  playhead: number | undefined
  playColor: string
}

/**
The bar numbers where they fit, and ▼ over the playhead.
*/
const headerRow = ({
  bars,
  cells,
  ticksPerCell,
  playhead,
  playColor,
}: Grid): Cell[] => {
  const header: Cell[] = Array.from(
    { length: ROLL_LABEL_WIDTH + cells },
    () => ({ char: ' ', dim: true })
  )
  let free = 0
  for (let bar = 0; bar < bars; bar++) {
    const cell = Math.ceil((bar * BAR_TICKS) / ticksPerCell - EPSILON)
    const number = String(bar + 1)
    if (cell < free || cell + number.length > cells) {
      continue
    }

    for (const [offset, char] of [...number].entries()) {
      header[ROLL_LABEL_WIDTH + cell + offset]!.char = char
    }

    free = cell + number.length + 1
  }

  if (playhead !== undefined) {
    header[ROLL_LABEL_WIDTH + playhead] = {
      char: PLAYHEAD_MARK,
      color: playColor,
      bold: true,
    }
  }

  return header
}

/**
Rows of empty grid, with the hint along the middle one.
*/
const emptyRows = (
  grid: readonly Cell[],
  rows: number,
  hint: string | undefined
): Cell[][] => {
  const empty = Array.from({ length: rows }, (): Cell[] => [
    { char: ' '.repeat(ROLL_LABEL_WIDTH) },
    ...grid.map((cell) => ({ ...cell })),
  ])
  if (hint !== undefined && hint !== '' && rows > 0) {
    const row = empty[Math.floor((rows - 1) / 2)]!
    const text = ` ${hint} `.slice(0, grid.length)
    for (const [offset, char] of [...text].entries()) {
      row[1 + offset] = { char }
    }
  }

  return empty
}

/**
What each cell of each row shows: how strongly a note is drawn there (0 for
none), and whether the loop is playing that note now.
*/
const markNotes = (
  notes: readonly RollNote[],
  rows: readonly RollRow[],
  { loopTicks, cells, ticksPerCell, playhead }: Grid,
  position: number | undefined
): { marks: number[][]; lit: boolean[][] } => {
  const tick =
    playhead === undefined || position === undefined
      ? undefined
      : position * loopTicks
  const marks = rows.map(() => Array.from({ length: cells }, () => 0))
  const lit = rows.map(() => Array.from({ length: cells }, () => false))
  for (const note of notes) {
    const row = rows.findIndex(
      ({ low, high }) => note.row >= low && note.row <= high
    )
    if (row === -1) {
      continue
    }

    const playing =
      tick !== undefined && sounding(note, tick, loopTicks, ticksPerCell)
    for (const [index, cell] of noteCells(
      note,
      loopTicks,
      cells,
      ticksPerCell
    ).entries()) {
      marks[row]![cell] = Math.max(
        marks[row]![cell]!,
        strength(index === 0, note.newest, note.accent)
      )
      lit[row]![cell] ||= playing
    }
  }

  return { marks, lit }
}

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
A row's name, lit while one of its notes is held. Notes outside the key
are dimmed.
*/
const labelCells = (
  row: RollRow,
  kind: RollKind,
  held: ReadonlySet<number>,
  color: string | undefined
): Cell[] => {
  const isHeld = [...held].some(
    (value) => value >= row.low && value <= row.high
  )
  const outside =
    kind.kind === 'notes' && row.low === row.high && !inKey(row.low, kind.key)
  const name = rowLabel(row, kind)
  return [
    isHeld
      ? { char: name, color, bold: true, inverse: true }
      : { char: name, dim: outside },
    { char: ' '.repeat(Math.max(0, ROLL_LABEL_WIDTH - name.length)) },
  ]
}

/**
Builds the roll as rows of styled cells, the bar numbers first. Exported for
tests.
*/
export const layoutPianoRoll = ({
  notes,
  rows: kind,
  loopTicks,
  position,
  recording = false,
  quantize = 'off',
  held = new Set(),
  color = 'cyan',
  width,
  height,
  hint,
}: PianoRollProps): Cell[][] => {
  const columns = width - ROLL_LABEL_WIDTH
  if (columns < 4 || height < 2) {
    return []
  }

  // Before there is a loop, an empty bar.
  const loop = loopTicks > 0 ? loopTicks : BAR_TICKS
  const bars = Math.max(1, Math.round(loop / BAR_TICKS))
  const snap = quantizeTicks(quantize)
  const perBar = cellsPerBar(bars, columns, snap > 0 ? BAR_TICKS / snap : 0)
  const cells = perBar === undefined ? columns : bars * perBar
  const shape: Grid = {
    loopTicks: loop,
    bars,
    cells,
    ticksPerCell: loop / cells,
    playhead:
      position === undefined || loopTicks <= 0
        ? undefined
        : Math.min(cells - 1, Math.max(0, Math.floor(position * cells))),
    playColor: recording ? 'red' : 'green',
  }
  // The playhead shows only along the bar numbers, so the rows below change
  // only as notes start and stop sounding.
  const grid = Array.from({ length: cells }, (_, cell) =>
    gridCell(cell, shape.ticksPerCell, snap)
  )
  const header = headerRow(shape)
  const rows = loopTicks > 0 ? rollRows(notes, kind.kind, height - 1) : []
  if (rows.length === 0) {
    return [header, ...emptyRows(grid, height - 1, hint)]
  }

  const { marks, lit } = markNotes(notes, rows, shape, position)
  return [
    header,
    ...rows.map((row, index): Cell[] => [
      ...labelCells(row, kind, held, color),
      ...marks[index]!.map((mark, cell) =>
        mark === 0
          ? { ...grid[cell]! }
          : noteCell(mark, lit[index]![cell]!, color)
      ),
    ]),
  ]
}

const sameStyle = (a: Cell, b: Cell) =>
  a.color === b.color &&
  a.bold === b.bold &&
  a.dim === b.dim &&
  a.inverse === b.inverse

/**
A row's cells joined into runs of one style, and a key that is the same
whenever the row looks the same.
*/
export const rowRuns = (
  cells: readonly Cell[]
): { runs: Cell[]; id: string } => {
  const runs: Cell[] = []
  for (const cell of cells) {
    const last = runs.at(-1)
    if (last && sameStyle(last, cell)) {
      last.char += cell.char
    } else {
      runs.push({ ...cell })
    }
  }

  const id = runs
    .map(
      (run) =>
        `${run.color ?? ''}${run.bold ? 'b' : ''}${run.dim ? 'd' : ''}${run.inverse ? 'i' : ''}:${run.char}`
    )
    .join('\u0000')
  return { runs, id }
}

type LineProps = { readonly runs: readonly Cell[]; readonly id: string }

/**
One row of the roll. It draws again only when the row looks different, so
the rows stay put while the playhead moves along the bar numbers.
*/
const Line = memo(
  ({ runs }: LineProps) => (
    <Text wrap="truncate">
      {runs.map((run, index) => (
        <Text
          // Runs have no identity of their own; their order is the row.
          key={index}
          bold={run.bold}
          dimColor={run.dim}
          inverse={run.inverse}
          color={ink(run.color)}
        >
          {run.char}
        </Text>
      ))}
    </Text>
  ),
  (before, after) => before.id === after.id
)

/**
The selected track's loop on a time grid, a row per note (or drum pad):
bar numbers along the top, `│` at each bar, `┊` at each beat and `·` on the
snap grid. A note of the newest layer, the one Delete takes back, starts
with ● and holds with ━; an older note with • and ─. An accent starts with
◆, or ♦ in an older layer. Notes the loop is playing show in inverse
video, and the names of notes being held light up. The playhead is ▼ over
the bar numbers, red while recording. Laid out as tPiano's roll is.
*/
export default function PianoRoll(props: PianoRollProps) {
  const rows = layoutPianoRoll(props)
  return (
    <Box flexDirection="column" flexShrink={0}>
      {rows.map((cells, index) => {
        const { runs, id } = rowRuns(cells)
        // Rows are positions on the screen.
        return <Line key={index} runs={runs} id={id} />
      })}
    </Box>
  )
}
