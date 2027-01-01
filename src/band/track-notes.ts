import type { LoopNote, NoteChange } from '@gfargo/tsoundkit/looper'
import type { EditableLoop } from '@gfargo/tsoundkit/note-edit'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import { PADS } from '../drums/pads.js'
import type { Looper, TrackEdit } from '../song/looper.js'
import { BEATS_PER_BAR, type RecordedEvent } from '../song/song.js'

const padRow = new Map(PADS.map((pad, index) => [pad.id, index]))

/**
What tSoundKit's editor sees of a recorded event, and the event it is.
*/
type Kept = LoopNote & { readonly event: RecordedEvent }

const VELOCITY = 127

const midiVelocity = (velocity: number): number =>
  Math.min(VELOCITY, Math.max(1, Math.round(velocity * VELOCITY)))

/**
How far a chord's highest note is above its lowest.
*/
const spanOf = ({ notes = [] }: RecordedEvent): number =>
  notes.length === 0 ? 0 : Math.max(...notes) - Math.min(...notes)

/**
The selected track's loop as tSoundKit's note editor changes it. A chord is
one note there, its lowest, and moves as one; a drum hit's pitch is its pad,
counted from the kick. Muted layers are left out, as they are on the roll.
*/
export class TrackNotes implements EditableLoop {
  readonly beatsPerBar = BEATS_PER_BAR
  private readonly kept = new WeakMap<RecordedEvent, Kept>()

  constructor(
    private readonly looper: Looper,
    private readonly selected: () => number
  ) {}

  get hasLoop(): boolean {
    return this.looper.hasLoop
  }

  get recordingNow(): boolean {
    return this.looper.recordingNow
  }

  get running(): boolean {
    return this.looper.running
  }

  get loopTicks(): number {
    return this.looper.song.loopTicks
  }

  get quantize(): Quantize {
    return this.looper.song.quantize
  }

  /**
  How far over its lowest note the widest of `notes` reaches.
  */
  widest(notes: ReadonlyArray<Readonly<LoopNote>>): number {
    return Math.max(0, ...this.eventsOf(notes).map((event) => spanOf(event)))
  }

  /**
  The recorded events behind `notes`.
  */
  eventsOf(notes: ReadonlyArray<Readonly<LoopNote>>): RecordedEvent[] {
    return notes.map((note) => (note as Kept).event)
  }

  editableNotes(): readonly LoopNote[] {
    const layers = this.looper.song.tracks[this.selected()]?.layers ?? []
    return layers
      .filter((layer) => layer.muted !== true)
      .flatMap((layer) => layer.events.map((event) => this.noteOf(event)))
      .toSorted((a, b) =>
        a.tick === b.tick ? a.midi - b.midi : a.tick - b.tick
      )
  }

  changeNotes(changes: readonly NoteChange[]): number {
    const { loopTicks } = this
    this.looper.changeEvents(
      this.selected(),
      changes.map(({ note, change }) => {
        const [event] = this.eventsOf([note])
        const { tick, length, velocity, midi } = change
        const drum = event!.pad !== undefined
        return {
          event: event!,
          change: {
            ...(tick !== undefined && {
              tick: ((tick % loopTicks) + loopTicks) % loopTicks,
            }),
            // A hit rings for as long as it does.
            ...(length !== undefined &&
              !drum && { length: Math.min(length, loopTicks) }),
            ...(velocity !== undefined &&
              velocity !== note.velocity && { velocity: velocity / VELOCITY }),
            ...(midi !== undefined &&
              (drum ? { pad: PADS[midi]!.id } : { by: midi - note.midi })),
          },
        }
      })
    )
    return changes.length
  }

  removeNotes(notes: ReadonlyArray<Readonly<LoopNote>>): number {
    this.looper.removeEvents(this.selected(), this.eventsOf(notes))
    return notes.length
  }

  copyNotes(
    notes: ReadonlyArray<Readonly<LoopNote>>,
    later: number
  ): readonly LoopNote[] {
    return this.looper
      .copyEvents(this.selected(), this.eventsOf(notes), later)
      .map((event) => this.noteOf(event))
  }

  /**
  Take back the last edit or snap. Notes as they were recorded are left for
  Backspace, outside the editor.
  */
  undoNote(): ReturnType<EditableLoop['undoNote']> {
    const edit = this.looper.undoEdit(this.selected())
    if (edit?.kind === 'snapped') {
      return { result: 'unsnapped', moved: edit.events.length }
    }

    const what = this.firstOf(edit)
    return edit === undefined || what === undefined
      ? { result: 'nothing' }
      : {
          result:
            edit.kind === 'removed'
              ? 'unremoved'
              : edit.kind === 'copied'
                ? 'undone'
                : 'unedited',
          ...what,
        }
  }

  bringBack(): ReturnType<EditableLoop['bringBack']> {
    const back = this.looper.bringBack(this.selected())
    switch (back.result) {
      case 'note': {
        return { result: 'note', note: this.noteOf(back.event) }
      }

      case 'edited': {
        const what = this.firstOf(back.edit)
        return what === undefined
          ? { result: 'nothing' }
          : {
              result: back.edit.kind === 'removed' ? 'removed' : 'edited',
              ...what,
            }
      }

      case 'layer': {
        return { result: 'layer' }
      }

      case 'snapped':
      case 'nothing': {
        return back
      }
    }
  }

  private firstOf(
    edit: TrackEdit | undefined
  ): { note: LoopNote; notes: number } | undefined {
    const first = edit?.events[0]
    return edit === undefined || first === undefined
      ? undefined
      : { note: this.noteOf(first), notes: edit.events.length }
  }

  /**
  The one note that stands for `event`, as the event is now.
  */
  private noteOf(event: RecordedEvent): LoopNote {
    const now = {
      midi:
        event.pad === undefined
          ? Math.min(...(event.notes ?? [0]))
          : (padRow.get(event.pad) ?? 0),
      tick: event.tick,
      length: event.length,
      velocity: midiVelocity(event.velocity),
      cycle: event.cycle,
    }
    const note = this.kept.get(event)
    if (note !== undefined) {
      return Object.assign(note, now)
    }

    const fresh = { ...now, event }
    this.kept.set(event, fresh)
    return fresh
  }
}
