import { beatsBetween } from '@gfargo/tsoundkit/click'
import {
  gridTicks,
  placeInLoop,
  snapTick,
  type Quantize,
} from '@gfargo/tsoundkit/quantize'
import { DEFAULT_UNDO_STEPS, UndoHistory } from '@gfargo/tsoundkit/undo'
import type { PadId } from '../drums/pads.js'
import type { Engine } from '../engine/engine.js'
import {
  BAR_TICKS,
  BEATS_PER_BAR,
  enterScene,
  MAX_TEMPO,
  MIN_TEMPO,
  PPQ,
  swingTick,
  unswingTick,
  type Layer,
  type RecordedEvent,
  type Song,
} from './song.js'

/**
- `stopped`: nothing plays.
- `armed`: the metronome counts; the first note starts the loop.
- `first`: recording the first loop; its length is open until Enter.
- `playing`: the loop repeats.
- `overdub`: the loop repeats and new notes are recorded on top.
*/
export type LooperState = 'stopped' | 'armed' | 'first' | 'playing' | 'overdub'

/**
A note being held while recording, finished when the key comes up.
*/
export type HeldRecording = {
  track: number
  event: RecordedEvent
  startTick: number
}

/**
Where something taken back came from, so Ctrl+Y can put it back: the layer,
the list of layers it was in (which says which scene), where it was in it,
and when it was taken back, counted across notes and layers.
*/
type TakenFrom = {
  layer: Layer
  layers: Layer[]
  index: number
  order: number
}

/**
A recorded note, remembered so Backspace can take it back. Once taken back
it also knows where it was, so Ctrl+Y can bring it back.
*/
type RememberedNote = {
  track: number
  event: RecordedEvent
  from?: TakenFrom & {
    /**
    Where the note was in its layer.
    */
    position: number
    /**
    Taking the note back left its layer empty, so the layer went too.
    */
    emptied: boolean
  }
}

/**
What an edit changes about a recorded note, chord or hit. Its pitch moves `by`
semitones, so that it goes back right after a change of key too.
*/
export type EventChange = {
  tick?: number
  length?: number
  velocity?: number
  by?: number
  pad?: PadId
}

type EventPlace = Pick<RecordedEvent, 'tick' | 'length' | 'velocity' | 'pad'>

/**
A note an edit put in a layer or took out of it, and where in it that was.
*/
type Placed = { event: RecordedEvent; layer: Layer; position: number }

/**
A track's notes changed after they were recorded, by a snap to the grid or on
the piano roll, with how each was and is, so Backspace can put them back. Once
taken back it knows when, so Ctrl+Y brings it back in order with notes and
layers.
*/
type RememberedEdit = {
  kind: 'snapped' | 'edited' | 'removed' | 'copied'
  track: number
  /**
  The track's layers in the scene it was changed in.
  */
  layers: Layer[]
  changes: Array<{
    event: RecordedEvent
    from: EventPlace
    to: EventPlace
    by: number
  }>
  added: Placed[]
  removed: Placed[]
  /**
  Layers the edit left empty, with their places in `layers`.
  */
  emptied: Array<{ layer: Layer; index: number }>
  order?: number
}

/**
An edit of a track's notes taken back or done again: what it was, and the
notes it changed, put in or took out.
*/
export type TrackEdit = {
  kind: RememberedEdit['kind']
  events: readonly RecordedEvent[]
}

/**
What Backspace took back a track's notes and snaps with before a clear, for
when the clear is taken back.
*/
export type UndoSteps = ReadonlyArray<RememberedNote | RememberedEdit>

const isEdit = (
  item: RememberedNote | RememberedEdit
): item is RememberedEdit => 'changes' in item

const placeOf = ({
  tick,
  length,
  velocity,
  pad,
}: RecordedEvent): EventPlace => ({
  tick,
  length,
  velocity,
  ...(pad !== undefined && { pad }),
})

/**
A layer taken back whole, with its notes, kept so Ctrl+Y can bring it back.
*/
type TakenLayer = TakenFrom & {
  track: number
  events: RecordedEvent[]
}

/**
What taking back a note did:
- `note`: took back that note (or drum hit).
- `layer`: the newest layer wasn't recorded here (converted, or from an
  earlier session), so it went in one go.
- `used-up`: the notes left were recorded too long ago to take back.
- `unsnapped`: put back where they were played the notes a snap moved.
- `unedited`: took back an edit made on the piano roll.
- `nothing`: the track has nothing recorded.
*/
export type NoteUndo =
  | { result: 'note'; event: RecordedEvent }
  | { result: 'unsnapped'; moved: number }
  | { result: 'unedited'; edit: TrackEdit }
  | { result: 'layer' | 'used-up' | 'nothing' }

/**
What bringing back did:
- `note`: brought back that note (or drum hit).
- `layer`: brought back a whole layer, now at `index` in the track's layers.
- `snapped`: snapped the notes of a snap taken back to the grid again.
- `edited`: did an edit taken back again.
- `nothing`: nothing taken back on the track can come back.
*/
export type BringBack =
  | { result: 'note'; event: RecordedEvent }
  | { result: 'layer'; index: number }
  | { result: 'snapped'; moved: number }
  | { result: 'edited'; edit: TrackEdit }
  | { result: 'nothing' }

/**
What snapping a track's notes to the grid did:
- `snapped`: moved `moved` notes onto the `quantize` grid.
- `on-grid`: every note is on the grid already.
- `grid-off`: there's no grid to snap to.
- `nothing`: the track has nothing recorded in this scene.
*/
export type TrackSnap =
  | { result: 'snapped'; moved: number; quantize: Quantize }
  | { result: 'on-grid' | 'grid-off' | 'nothing' }

/**
What picking a scene did:
- `now`: it plays now (the loop was stopped or waiting for a first note).
- `next-bar`: it starts on the next bar.
- `stay`: it was the scene playing, so nothing waits to start.
- `recording`: the first loop is still being recorded.
- `missing`: there's no such scene.
*/
export type SceneChange = 'now' | 'next-bar' | 'stay' | 'recording' | 'missing'

/**
A recorded note or chord whose notes changed, with the notes it had.
*/
export type MovedNotes = {
  event: RecordedEvent
  notes: readonly number[]
}

/**
Where bars should start, in engine frames, when the looper plays in time
with something else (`--sync`).
*/
export type BarClock = {
  /**
  The first bar line that can still be reached in time to be heard on it.
  */
  nextBar(): number
  /**
  The bar line nearest to `frame`, or undefined to leave the looper's own
  bars where they are (when its tempo can't match).
  */
  nearestBar(frame: number): number | undefined
}

/**
How far ahead of a bar line the looper moves it onto the bar clock, in
seconds: early enough that a bar pulled earlier still sounds on time.
*/
const ALIGN_AHEAD = 0.05

/**
The most notes kept for a capture: more than anyone plays in one loop.
*/
const MAX_HEARD = 512

/**
The loop recorder and player. Time is counted in ticks from `anchor`, the
engine frame where the loop's first pass begins; the loop repeats every
`song.loopTicks`. Recording happens at the frame the player heard, so a
note lands where it sounded, not where the audio buffer was.
*/
export class Looper {
  state: LooperState = 'stopped'
  /**
  Which track new notes are recorded on.
  */
  recordTrack = 0
  /**
  Engine frame of tick 0.
  */
  private anchor = 0
  /**
  The layer being recorded on this pass, per track.
  */
  private readonly recording = new Map<number, Layer>()
  private readonly held = new Set<HeldRecording>()
  /**
  Notes played over the loop with recording off, oldest first, and the tick
  each was played at.
  */
  private heardNotes: Array<{
    track: number
    event: RecordedEvent
    at: number
  }> = []

  /**
  Notes recorded this session, newest last, for taking back one at a time.
  */
  private readonly notes: UndoHistory<RememberedNote | RememberedEdit>
  /**
  Recorded notes an edit took out. Backspace brings them back before it gets to
  them, so they aren't forgotten.
  */
  private readonly editedOut = new WeakSet<RecordedEvent>()
  /**
  Layers recorded this session (not converted or loaded).
  */
  private readonly recordedLayers = new WeakSet<Layer>()
  /**
  Layers taken back whole since the last note was recorded, newest last.
  Their notes stay in `notes`, skipped, so they can be taken back one at a
  time again once the layer is brought back.
  */
  private takenLayers: TakenLayer[] = []
  /**
  Counts take-backs, so Ctrl+Y brings back notes and layers newest first.
  */
  private takeBacks = 0
  /**
  Last block's end tick, to notice a new pass.
  */
  private lastCycle = 0
  /**
  The tick scheduling has reached. Each block carries on from it, so moving
  the bars onto the bar clock never plays a note twice or skips one.
  Undefined after a jump, such as starting again from the top.
  */
  private scheduledTick: number | undefined
  /**
  The bar line last checked against the bar clock.
  */
  private checkedBar: number | undefined
  /**
  Check the bars against the bar clock at the next block, not only at the
  next bar line: after a tempo change from elsewhere.
  */
  private alignNow = false
  /**
  The scene that starts on the next bar, picked while the loop plays.
  */
  nextScene: number | undefined
  /**
  Whether `armed` came from a scene change, with the band playing on into
  a scene with no loop yet, rather than from the record key.
  */
  private armedByScene = false
  /**
  Whether play started on the bar clock's next bar, so it may be waiting a
  while for it to come round: not after a scene change, or on its own time.
  */
  private onClockBar = false
  /**
  With `--sync`: where bars start, so the loop plays in time with the other
  apps. Without it the looper keeps its own time.
  */
  barClock?: BarClock
  onChange?: () => void

  constructor(
    readonly song: Song,
    private readonly engine: Engine,
    private readonly sampleRate: number,
    undoNotes = DEFAULT_UNDO_STEPS
  ) {
    this.notes = new UndoHistory(undoNotes)
    engine.onBlock = (from, to) => {
      this.block(from, to)
    }
  }

  get framesPerTick(): number {
    return (this.sampleRate * 60) / (this.song.tempo * PPQ)
  }

  /**
  Ticks since tick 0 at an engine frame (not wrapped).
  */
  tickAt(frame: number): number {
    return (frame - this.anchor) / this.framesPerTick
  }

  frameAt(tick: number): number {
    return this.anchor + tick * this.framesPerTick
  }

  get running(): boolean {
    return this.state !== 'stopped'
  }

  get recordingNow(): boolean {
    return this.state === 'first' || this.state === 'overdub'
  }

  get hasLoop(): boolean {
    return this.song.loopTicks > 0
  }

  /**
  Where the loop is, 0-1, for the progress bar.
  */
  position(frame: number): number {
    if (!this.hasLoop) {
      return 0
    }

    const tick = this.tickAt(frame)
    const loop = this.song.loopTicks
    return placeInLoop(tick, loop).position / loop
  }

  /**
  Beat and bar at a frame, counted from the loop start (1-based).
  */
  beatAt(frame: number): { bar: number; beat: number } {
    let tick = this.tickAt(frame)
    if (this.hasLoop) {
      const loop = this.song.loopTicks
      tick = placeInLoop(tick, loop).position
    }

    const beats = Math.floor(tick / PPQ)
    return {
      bar: Math.floor(beats / 4) + 1,
      beat: (((beats % 4) + 4) % 4) + 1,
    }
  }

  /**
  Length of the loop being recorded so far, in bars (rounded up).
  */
  recordedBars(frame: number): number {
    return Math.max(1, Math.ceil(this.tickAt(frame) / BAR_TICKS))
  }

  /**
  Change the tempo, keeping the position steady. A tempo set here is a whole
  number; one from another app (`exact`) is kept as it is, so both play at
  the same speed.
  */
  setTempo(tempo: number, { exact = false } = {}): void {
    const { frame } = this.engine
    const tick = this.tickAt(frame)
    this.song.tempo = Math.min(
      MAX_TEMPO,
      Math.max(
        MIN_TEMPO,
        exact ? Math.round(tempo * 1000) / 1000 : Math.round(tempo)
      )
    )
    this.engine.tempo = this.song.tempo
    // Keep the position steady across the change.
    this.anchor = frame - tick * this.framesPerTick
    this.reschedule()
  }

  /**
  Line the bars up with the bar clock at the next block, wherever the
  playhead is.
  */
  realign(): void {
    this.alignNow = true
  }

  /**
  Engine frame for tick 0 when starting: the next bar on the bar clock, or
  right away.
  */
  private startFrame(): number {
    this.scheduledTick = undefined
    this.checkedBar = undefined
    this.alignNow = false
    const bar = this.barClock?.nextBar()
    this.onClockBar = bar !== undefined
    return bar ?? this.engine.frame + Math.round(this.sampleRate * 0.01)
  }

  /**
  Whether the loop is waiting for its first bar to come round (with
  `--sync`, play starts on the next bar).
  */
  waiting(frame: number): boolean {
    return this.running && this.tickAt(frame) < 0
  }

  /**
  The engine frame play starts on while, at `frame`, it waits for the bar
  clock's next bar (`--sync`) and nothing has been heard yet. Undefined
  otherwise: once the first downbeat is heard, and in the few milliseconds
  before play on its own time or a scene changed on the bar is heard.
  */
  startsAt(frame: number): number | undefined {
    return this.onClockBar && this.waiting(frame) ? this.anchor : undefined
  }

  /**
  The engine frame the scene picked to come next starts on: the bar line
  scheduling reaches next. Undefined when no scene waits.
  */
  sceneStartsAt(): number | undefined {
    if (this.nextScene === undefined || !this.running) {
      return undefined
    }

    const tick = this.scheduledTick ?? this.tickAt(this.engine.frame)
    return this.frameAt(Math.ceil(tick / BAR_TICKS) * BAR_TICKS)
  }

  /**
  Start the loop (or the metronome, with no loop yet) from the top.
  */
  play(): void {
    if (!this.hasLoop) {
      this.arm()
      return
    }

    this.heardNotes = []
    this.anchor = this.startFrame()
    this.lastCycle = 0
    // Pass numbers start again, so everything recorded plays at once.
    for (const track of this.song.tracks) {
      for (const layer of track.layers) {
        for (const event of layer.events) {
          event.cycle = -1
        }
      }
    }

    this.state = 'playing'
    this.engine.cancel()
    this.changed()
  }

  /**
  Stop playing. Stopping during the first take closes its loop, as the
  record key would, so the take is kept and plays back next time.
  */
  stop(heard = this.engine.frame): void {
    this.heardNotes = []
    if (this.state === 'first') {
      let played = false
      for (const layer of this.recording.values()) {
        played ||= layer.events.length > 0
      }

      if (played) {
        this.closeFirstLoop(heard)
      } else {
        this.recording.clear()
      }
    }

    this.finishHeld(heard)
    this.closeRecording()
    // A scene that was to start on the next bar is the one that plays next.
    if (this.nextScene !== undefined) {
      enterScene(this.song, this.nextScene)
      this.nextScene = undefined
    }

    this.state = 'stopped'
    this.scheduledTick = undefined
    this.engine.cancel()
    this.engine.now({ type: 'allOff' })
    this.changed()
  }

  /**
  A loop button: end what is being recorded and go on playing the loop, where
  the record key would go on overdubbing. Stopped, it plays the loop. With no
  loop to play it does nothing. Returns whether the loop plays now.
  */
  closeTake(heard: number): boolean {
    if (this.state === 'first') {
      this.record(heard)
    }

    if (this.state === 'overdub') {
      this.record(heard)
    } else if (this.state === 'stopped' && this.hasLoop) {
      this.play()
    }

    return this.state === 'playing'
  }

  /**
  Wait for the first note, with the metronome counting.
  */
  arm(): void {
    this.anchor = this.startFrame()
    this.lastCycle = 0
    this.state = 'armed'
    this.armedByScene = false
    this.engine.cancel()
    this.changed()
  }

  /**
  The record key: arm, close the first loop, or toggle overdub.
  */
  record(heard: number): void {
    switch (this.state) {
      case 'stopped': {
        if (this.hasLoop) {
          this.play()
          this.startOverdub()
        } else {
          this.arm()
        }

        break
      }

      case 'armed': {
        this.stop()
        break
      }

      case 'first': {
        this.closeFirstLoop(heard)
        break
      }

      case 'playing': {
        this.startOverdub()
        break
      }

      case 'overdub': {
        this.finishHeld(heard)
        this.closeRecording()
        this.state = 'playing'
        this.changed()
        break
      }
    }
  }

  /**
  Play another scene. While the loop plays it starts on the next bar, from
  its top; stopped, or waiting for a first note, it's there right away. A
  scene with a loop also waits for the next bar when the band played on into
  an empty scene and its click is counting. Recording stops when the scene
  changes.
  */
  goToScene(index: number): SceneChange {
    if (index < 0 || index >= this.song.scenes.length) {
      return 'missing'
    }

    if (this.state === 'first') {
      return 'recording'
    }

    if (index === this.song.scene) {
      const waited = this.nextScene !== undefined
      this.nextScene = undefined
      if (waited) {
        this.changed()
      }

      return 'stay'
    }

    if (
      this.hasLoop &&
      (this.state === 'playing' || this.state === 'overdub')
    ) {
      this.nextScene = index
      this.changed()
      return 'next-bar'
    }

    // Moved on from a playing loop into an empty scene, the click keeps the
    // bars going: a scene with a loop comes in on the next of them.
    if (
      this.state === 'armed' &&
      this.armedByScene &&
      (this.song.scenes[index]?.loopTicks ?? 0) > 0
    ) {
      this.nextScene = index
      this.changed()
      return 'next-bar'
    }

    if (this.state === 'armed') {
      this.stop()
    }

    this.nextScene = undefined
    enterScene(this.song, index)
    this.reschedule()
    this.changed()
    return 'now'
  }

  /**
  At a bar line while the loop plays: the next scene takes over from its
  top. What was being recorded stays in the scene it was recorded in.
  */
  private changeScene(barFrame: number): void {
    const index = this.nextScene
    this.nextScene = undefined
    if (index === undefined) {
      return
    }

    this.heardNotes = []
    this.finishHeld(barFrame)
    this.closeRecording()
    enterScene(this.song, index)
    this.anchor = barFrame
    this.onClockBar = false
    this.lastCycle = 0
    this.checkedBar = undefined
    for (const track of this.song.tracks) {
      for (const layer of track.layers) {
        for (const event of layer.events) {
          event.cycle = -1
        }
      }
    }

    // A scene with no loop yet waits for its first note, the click going on.
    this.state = this.hasLoop ? 'playing' : 'armed'
    this.armedByScene = this.state === 'armed'
    this.changed()
  }

  private startOverdub(): void {
    this.heardNotes = []
    this.state = 'overdub'
    this.changed()
  }

  private cycleAt(frame: number): number {
    return this.hasLoop
      ? placeInLoop(this.tickAt(frame), this.song.loopTicks).pass
      : 0
  }

  private closeFirstLoop(heard: number): void {
    const end = this.tickAt(heard)
    const bars = Math.max(1, Math.round(end / BAR_TICKS))
    const loop = bars * BAR_TICKS
    this.finishHeld(heard)
    this.song.loopTicks = loop
    for (const layer of this.recording.values()) {
      for (const event of layer.events) {
        // Fold notes played before the start or past the end into the loop.
        const { position, pass } = placeInLoop(event.tick, loop)
        event.cycle = pass
        event.tick = position
        event.length = Math.min(event.length, loop)
      }
    }

    this.closeRecording()
    // Keep recording on top: each pass becomes its own layer.
    this.state = 'overdub'
    this.lastCycle = this.cycleAt(this.engine.frame)
    this.changed()
  }

  private closeRecording(): void {
    for (const [track, layer] of this.recording) {
      if (layer.events.length > 0) {
        this.song.tracks[track]?.layers.push(layer)
      }
    }

    this.recording.clear()
  }

  private layerFor(track: number): Layer {
    let layer = this.recording.get(track)
    if (!layer) {
      layer = { events: [] }
      this.recordedLayers.add(layer)
      this.recording.set(track, layer)
    }

    return layer
  }

  private snap(tick: number): number {
    return snapTick(tick, this.song.quantize, PPQ)
  }

  /**
  A note or chord starts while recording. Returns a handle for `noteEnd`,
  or undefined when not recording.
  */
  noteStart(
    track: number,
    {
      notes,
      pad,
      velocity,
    }: {
      notes?: number[] | undefined
      pad?: RecordedEvent['pad']
      velocity: number
    },
    heard: number
  ): HeldRecording | undefined {
    if (this.state === 'armed') {
      // The first note starts the loop. Played close to a click, the loop
      // starts on that click so the count-in and the loop agree; played
      // anywhere else, it starts right on the note. In time with other apps
      // it starts on the bar the note falls in (or the next one, just before
      // it), so its bars stay on theirs.
      const tick = this.tickAt(heard)
      if (this.barClock) {
        const bar = Math.floor((tick + PPQ / 4) / BAR_TICKS) * BAR_TICKS
        this.anchor = this.frameAt(bar)
      } else {
        const beat = Math.round(tick / PPQ) * PPQ
        this.anchor =
          Math.abs(tick - beat) <= PPQ / 4 ? this.frameAt(beat) : heard
      }

      this.scheduledTick = undefined
      this.checkedBar = undefined
      this.onClockBar = false
      this.state = 'first'
      // Recording here: a scene picked to come next waits no longer.
      this.nextScene = undefined
      this.changed()
    }

    // Played over the loop with recording off, it's kept for a capture.
    const over = !this.waiting(heard) && this.state === 'playing'
    if (!over && !this.recordingNow) {
      return undefined
    }

    const raw = this.tickAt(heard)
    // A note played on a swung sixteenth records as that sixteenth.
    let tick = this.snap(unswingTick(raw, this.song.swing))
    let cycle = 0
    if (this.hasLoop) {
      const loop = this.song.loopTicks
      const placed = placeInLoop(tick, loop)
      tick = placed.position
      cycle = placed.pass
    }

    const event: RecordedEvent = {
      tick,
      length: 0,
      velocity,
      ...(notes !== undefined && { notes: [...notes] }),
      ...(pad !== undefined && { pad }),
      cycle,
    }
    // A note snapped onto a tick that already passed this cycle would play
    // twice; one snapped ahead hasn't played yet, so mark it to wait a pass
    // either way.
    if (this.hasLoop && cycle < this.cycleAt(heard)) {
      event.cycle = this.cycleAt(heard)
    }

    if (over) {
      this.heardNotes.push({ track, event, at: raw })
      if (this.heardNotes.length > MAX_HEARD) {
        this.heardNotes.shift()
      }

      if (pad !== undefined) {
        return undefined
      }

      const handle = { track, event, startTick: raw }
      this.held.add(handle)
      return handle
    }

    this.layerFor(track).events.push(event)
    // Something new: what was taken back can no longer come back.
    this.dropTakenLayers()
    this.notes.add({ track, event })
    if (pad !== undefined) {
      this.changed()
      return undefined
    }

    const handle = { track, event, startTick: raw }
    this.held.add(handle)
    this.changed()
    return handle
  }

  /**
  Make what was played over the loop with recording off a layer on each track
  it was played on: the notes of the last time round. Backspace takes them
  back as it does recorded ones. Returns how many there were.
  */
  capture(): number {
    const last = this.heardNotes.at(-1)
    if (last === undefined || this.state !== 'playing') {
      return 0
    }

    const from = last.at - this.song.loopTicks
    const notes = this.heardNotes.filter(({ at }) => at > from)
    this.heardNotes = []
    this.dropTakenLayers()
    const layers = new Map<number, Layer>()
    for (const { track, event } of notes) {
      let layer = layers.get(track)
      if (layer === undefined) {
        layer = { events: [] }
        this.recordedLayers.add(layer)
        layers.set(track, layer)
        this.song.tracks[track]?.layers.push(layer)
      }

      layer.events.push(event)
      this.notes.add({ track, event })
    }

    this.reschedule()
    this.changed()
    return notes.length
  }

  noteEnd(handle: HeldRecording | undefined, heard: number): void {
    if (!handle || !this.held.has(handle)) {
      return
    }

    this.held.delete(handle)
    const length = Math.max(
      1,
      Math.round(this.tickAt(heard) - handle.startTick)
    )
    handle.event.length = this.hasLoop
      ? Math.min(length, this.song.loopTicks)
      : length
  }

  private finishHeld(heard: number): void {
    // A Set's iterator copes with handles deleted along the way.
    for (const handle of this.held) {
      this.noteEnd(handle, heard)
    }
  }

  /**
  How many recorded notes Backspace can take back.
  */
  get undoNotes(): number {
    return this.notes.budget
  }

  /**
  Take back the newest note on a track. A layer that wasn't recorded here
  goes in one go, and with a budget of 0 every undo takes a whole layer.
  */
  undoNote(track: number): NoteUndo {
    // Before the layers: an edit may have emptied them, and a layer from an
    // earlier session goes in one go only after the edits made to it.
    const edit = this.undoEdit(track)
    if (edit !== undefined) {
      return edit.kind === 'snapped'
        ? { result: 'unsnapped', moved: edit.events.length }
        : { result: 'unedited', edit }
    }

    const current = this.recording.get(track)
    const newest =
      current && current.events.length > 0
        ? current
        : this.song.tracks[track]?.layers.at(-1)
    if (!newest) {
      return { result: 'nothing' }
    }

    if (this.notes.budget === 0 || !this.recordedLayers.has(newest)) {
      return this.undoLayer(track) ? { result: 'layer' } : { result: 'nothing' }
    }

    // Notes recorded in another scene wait there for their own Backspace,
    // and notes on a layer taken back whole wait for it to come back.
    // An edit waits in its own scene too.
    const taken = this.notes.takeBack({
      matches: (item) =>
        !isEdit(item) &&
        item.track === track &&
        this.layerHolding(item) !== undefined,
      isGone: (item) =>
        isEdit(item)
          ? !this.inSong(item.track, item.layers)
          : this.layerHolding(item) === undefined &&
            !this.inOtherScene(item) &&
            !this.inTakenLayer(item) &&
            !this.editedOut.has(item.event),
    })
    if (!taken || isEdit(taken)) {
      return { result: 'used-up' }
    }

    const layer = this.layerHolding(taken)!
    const { layers } = this.song.tracks[track]!
    const position = layer.events.indexOf(taken.event)
    layer.events = layer.events.filter((event) => event !== taken.event)
    const emptied = layer.events.length === 0
    const index = layers.includes(layer) ? layers.indexOf(layer) : layers.length
    if (layer !== current && emptied) {
      layers.splice(index, 1)
    }

    taken.from = {
      layer,
      layers,
      index,
      order: ++this.takeBacks,
      position,
      emptied,
    }

    for (const handle of this.held) {
      if (handle.event === taken.event) {
        this.held.delete(handle)
      }
    }

    for (const note of taken.event.notes ?? []) {
      this.engine.now({ type: 'noteOff', track, note })
    }

    this.reschedule()
    this.changed()
    return { result: 'note', event: taken.event }
  }

  /**
  Remove the newest layer on a track (the one being recorded first).
  */
  undoLayer(track: number): boolean {
    const current = this.recording.get(track)
    const layers = this.song.tracks[track]?.layers
    if (current && current.events.length > 0) {
      this.takeLayer(track, current, layers?.length ?? 0)
      current.events = []
      this.engine.now({ type: 'allOff', track })
      this.changed()
      return true
    }

    if (layers && layers.length > 0) {
      this.takeLayer(track, layers.pop()!, layers.length)
      this.reschedule()
      this.engine.now({ type: 'allOff', track })
      this.changed()
      return true
    }

    return false
  }

  /**
  Mute or unmute one of a track's layers, counted from the oldest. A muted
  layer stays in the song and can be turned back on.
  */
  setLayerMuted(track: number, index: number, muted: boolean): boolean {
    const layer = this.song.tracks[track]?.layers[index]
    if (!layer) {
      return false
    }

    if (muted) {
      layer.muted = true
    } else {
      delete layer.muted
    }

    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
    return true
  }

  /**
  Remove one of a track's layers, counted from the oldest, whichever it is.
  */
  deleteLayer(track: number, index: number): boolean {
    const layers = this.song.tracks[track]?.layers
    const layer = layers?.[index]
    if (!layers || !layer) {
      return false
    }

    layers.splice(index, 1)
    this.takeLayer(track, layer, index)
    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
    return true
  }

  /**
  How many notes and layers taken back can be brought back, on any track.
  */
  get canBringBack(): number {
    return this.notes.redoSize + this.takenLayers.length
  }

  /**
  Ctrl+Y: bring back the note or layer taken back last on a track, in the
  scene playing. Bringing back again brings back the one before.
  */
  bringBack(track: number): BringBack {
    const layers = this.song.tracks[track]?.layers
    if (!layers) {
      return { result: 'nothing' }
    }

    this.takenLayers = this.takenLayers.filter((taken) =>
      this.inSong(taken.track, taken.layers)
    )
    const newestLayer = this.takenLayers.findLast(
      (taken) => taken.track === track && taken.layers === layers
    )
    const note = this.notes.bringBack({
      matches(each) {
        const taken = isEdit(each)
          ? { layers: each.layers, order: each.order }
          : each.from
        return (
          each.track === track &&
          taken?.layers === layers &&
          taken.order !== undefined &&
          (newestLayer === undefined || taken.order > newestLayer.order)
        )
      },
      isGone: (each) =>
        isEdit(each)
          ? each.order === undefined || !this.inSong(each.track, each.layers)
          : each.from === undefined ||
            !this.inSong(each.track, each.from.layers) ||
            !this.canReturn(each),
    })
    if (note && isEdit(note)) {
      delete note.order
      const edit = this.applyEdit(note, 'to')
      return edit.kind === 'snapped'
        ? { result: 'snapped', moved: edit.events.length }
        : { result: 'edited', edit }
    }

    if (note?.from) {
      const { layer, index, position } = note.from
      layer.events.splice(
        Math.min(position, layer.events.length),
        0,
        note.event
      )
      if (this.recording.get(track) !== layer && !layers.includes(layer)) {
        layers.splice(Math.min(index, layers.length), 0, layer)
      }

      delete note.from
      this.reschedule()
      this.changed()
      return { result: 'note', event: note.event }
    }

    if (newestLayer === undefined) {
      return { result: 'nothing' }
    }

    this.takenLayers.splice(this.takenLayers.indexOf(newestLayer), 1)
    const { layer, events } = newestLayer
    layer.events = events
    let index = layers.indexOf(layer)
    if (index === -1 && this.recording.get(track) !== layer) {
      index = Math.min(newestLayer.index, layers.length)
      layers.splice(index, 0, layer)
    }

    this.reschedule()
    this.changed()
    return {
      result: 'layer',
      index: index === -1 ? layers.length : index,
    }
  }

  /**
  Keep a layer taken back whole, so Ctrl+Y can bring it back.
  */
  private takeLayer(track: number, layer: Layer, index: number): void {
    this.takenLayers.push({
      track,
      layer,
      layers: this.song.tracks[track]!.layers,
      index,
      order: ++this.takeBacks,
      events: layer.events,
    })
  }

  /**
  Layers taken back can't come back once something new is recorded: forget
  them and their notes.
  */
  private dropTakenLayers(): void {
    const gone = new Set(this.takenLayers.flatMap((taken) => taken.events))
    this.takenLayers = []
    if (gone.size > 0) {
      this.notes.forget((note) => !isEdit(note) && gone.has(note.event))
    }
  }

  /**
  Whether a remembered note is on a layer taken back whole.
  */
  private inTakenLayer(note: RememberedNote): boolean {
    return this.takenLayers.some(
      (taken) => taken.track === note.track && taken.events.includes(note.event)
    )
  }

  /**
  Whether a list of layers is still part of the song, in any scene.
  */
  private inSong(track: number, layers: Layer[]): boolean {
    return (
      this.song.tracks[track]?.layers === layers ||
      this.song.scenes.some((scene) => scene.layers[track] === layers)
    )
  }

  /**
  Whether a note taken back still has somewhere to go back to: its layer,
  or the place its layer was when taking the note back emptied it. A layer
  taken back whole since keeps its place for when it comes back.
  */
  private canReturn(note: RememberedNote): boolean {
    const { from } = note
    if (!from) {
      return false
    }

    return (
      from.emptied ||
      this.recording.get(note.track) === from.layer ||
      from.layers.includes(from.layer) ||
      this.takenLayers.some((taken) => taken.layer === from.layer)
    )
  }

  /**
  The layer a remembered note is still in, if any.
  */
  private layerHolding(note: RememberedNote): Layer | undefined {
    const current = this.recording.get(note.track)
    if (current?.events.includes(note.event)) {
      return current
    }

    return this.song.tracks[note.track]?.layers.find((layer) =>
      layer.events.includes(note.event)
    )
  }

  /**
  Whether a remembered note is in a scene other than the one playing.
  */
  private inOtherScene(note: RememberedNote): boolean {
    return this.song.scenes.some(
      (scene, index) =>
        index !== this.song.scene &&
        scene.layers[note.track]?.some((layer) =>
          layer.events.includes(note.event)
        )
    )
  }

  /**
  Snap a track's notes in the scene playing to the grid, as if each had
  been played on it: notes recorded with the grid off, or on another grid.
  Lengths stay, notes still held stay where they are, and a note snapped
  onto the loop's end wraps round to its start. Backspace takes the snap
  back, in turn with notes, and Ctrl+Y does it again. The grid is the song's
  unless another is given.
  */
  snapTrack(track: number, quantize: Quantize = this.song.quantize): TrackSnap {
    const state = this.song.tracks[track]
    const current = this.recording.get(track)
    const layers = [...(state?.layers ?? []), ...(current ? [current] : [])]
    const events = layers.flatMap((layer) => layer.events)
    if (!state || !this.hasLoop || events.length === 0) {
      return { result: 'nothing' }
    }

    if (gridTicks(quantize, PPQ) === 0) {
      return { result: 'grid-off' }
    }

    const held = new Set([...this.held].map((handle) => handle.event))
    const changes: RememberedEdit['changes'] = []
    for (const event of events) {
      const to = snapTick(event.tick, quantize, PPQ, {
        loop: this.song.loopTicks,
      })
      if (held.has(event) || to === event.tick) {
        continue
      }

      const from = placeOf(event)
      changes.push({ event, from, to: { ...from, tick: to }, by: 0 })
    }

    if (changes.length === 0) {
      return { result: 'on-grid' }
    }

    this.edit('snapped', track, { changes })
    return { result: 'snapped', moved: changes.length, quantize }
  }

  /**
  Change recorded notes of a track in the scene playing: where they are, how
  long or loud, or their pitch. Each change is one for Backspace to take back,
  however many notes it has.
  */
  changeEvents(
    track: number,
    wanted: ReadonlyArray<{ event: RecordedEvent; change: EventChange }>
  ): void {
    const changes = wanted.map(({ event, change: { by = 0, ...place } }) => {
      const from = placeOf(event)
      return { event, from, to: { ...from, ...place }, by }
    })
    this.edit('edited', track, { changes })
  }

  /**
  Take recorded notes out of a track.
  */
  removeEvents(track: number, events: readonly RecordedEvent[]): void {
    const gone = new Set(events)
    const removed = (this.song.tracks[track]?.layers ?? []).flatMap((layer) =>
      layer.events
        .map((event, position) => ({ event, layer, position }))
        .filter(({ event }) => gone.has(event))
    )
    this.edit('removed', track, { removed })
  }

  /**
  Copy recorded notes of a track to `later` ticks on, round the loop, each into
  the layer it is from. Returns the copies.
  */
  copyEvents(
    track: number,
    events: readonly RecordedEvent[],
    later: number
  ): RecordedEvent[] {
    const wanted = new Set(events)
    const loop = this.song.loopTicks
    const added = (this.song.tracks[track]?.layers ?? []).flatMap((layer) =>
      layer.events
        .filter((event) => wanted.has(event))
        .map((event, index) => ({
          event: {
            ...event,
            ...(event.notes !== undefined && { notes: [...event.notes] }),
            tick: placeInLoop(event.tick + later, loop).position,
            // It can sound on this pass already: nobody has just played it.
            cycle: -1,
          },
          layer,
          position: layer.events.length + index,
        }))
    )
    this.edit('copied', track, { added })
    return added.map(({ event }) => event)
  }

  private edit(
    kind: RememberedEdit['kind'],
    track: number,
    what: Partial<Pick<RememberedEdit, 'changes' | 'added' | 'removed'>>
  ): void {
    const state = this.song.tracks[track]
    const edit: RememberedEdit = {
      kind,
      track,
      layers: state?.layers ?? [],
      changes: [],
      added: [],
      removed: [],
      emptied: [],
      ...what,
    }
    if (edit.changes.length + edit.added.length + edit.removed.length === 0) {
      return
    }

    this.applyEdit(edit, 'to')
    // Something new: what was taken back can no longer come back.
    this.dropTakenLayers()
    this.notes.add(edit)
  }

  /**
  Take back a snap or an edit of a track, when that is the newest thing done to
  it: for a button that takes back a whole layer otherwise. Undefined when it
  was something else.
  */
  undoEdit(track: number, kind?: TrackEdit['kind']): TrackEdit | undefined {
    const layers = this.song.tracks[track]?.layers
    const newest = this.notes.newest(
      (item) =>
        item.track === track &&
        (isEdit(item)
          ? item.layers === layers && this.holdsEdited(item)
          : this.layerHolding(item) !== undefined)
    )
    if (
      newest === undefined ||
      !isEdit(newest) ||
      (kind !== undefined && newest.kind !== kind)
    ) {
      return undefined
    }

    this.notes.takeBack({ matches: (item) => item === newest })
    newest.order = ++this.takeBacks
    return this.applyEdit(newest, 'from')
  }

  /**
  Whether any note an edit changed is still there, or there is one to bring
  back: with its layer taken back there is nothing to put back.
  */
  private holdsEdited({
    track,
    layers,
    changes,
    added,
    removed,
    emptied,
  }: RememberedEdit): boolean {
    return (
      changes.some(({ event }) => this.holds(track, layers, event)) ||
      added.some(({ event }) => this.holds(track, layers, event)) ||
      removed.some(
        ({ layer }) =>
          layers.includes(layer) || emptied.some((each) => each.layer === layer)
      )
    )
  }

  private holds(
    track: number,
    layers: readonly Layer[],
    event: RecordedEvent
  ): boolean {
    return (
      this.recording.get(track)?.events.includes(event) === true ||
      layers.some((layer) => layer.events.includes(event))
    )
  }

  /**
  Do an edit (`to`), or put things back as they were before it (`from`). A note
  moved from behind the playhead to just ahead of it waits for the next pass, so
  it isn't heard twice. Returns what it was, with the notes it reached.
  */
  private applyEdit(edit: RememberedEdit, where: 'from' | 'to'): TrackEdit {
    const { kind, track, layers } = edit
    const loop = this.song.loopTicks
    const playing =
      this.hasLoop && (this.state === 'playing' || this.state === 'overdub')
    const now = this.tickAt(this.engine.frame)
    const pass = playing ? placeInLoop(now, loop).pass : 0
    const playhead = now - pass * loop
    const events: RecordedEvent[] = []
    for (const { event, by, ...places } of edit.changes) {
      if (!this.holds(track, layers, event)) {
        continue
      }

      const place = places[where]
      if (playing && event.tick < playhead && place.tick >= playhead) {
        event.cycle = Math.max(event.cycle, pass)
      }

      Object.assign(event, place)
      if (by !== 0 && event.notes !== undefined) {
        event.notes = event.notes.map((note) =>
          where === 'to' ? note + by : note - by
        )
      }

      events.push(event)
    }

    const [outgoing, incoming] =
      where === 'to' ? [edit.removed, edit.added] : [edit.added, edit.removed]
    for (const { layer, index } of edit.emptied) {
      if (!layers.includes(layer)) {
        layers.splice(Math.min(index, layers.length), 0, layer)
      }
    }

    edit.emptied = []
    for (const { event, layer, position } of incoming) {
      layer.events.splice(Math.min(position, layer.events.length), 0, event)
      this.editedOut.delete(event)
      events.push(event)
    }

    for (const { event, layer } of outgoing) {
      layer.events = layer.events.filter((each) => each !== event)
      this.editedOut.add(event)
      events.push(event)
    }

    // Oldest last, so that each goes back in its place the other way round.
    for (const layer of new Set(outgoing.map((each) => each.layer))) {
      const index = layers.indexOf(layer)
      if (index === -1 || layer.events.length > 0) {
        continue
      }

      edit.emptied.unshift({ layer, index })
      layers.splice(index, 1)
    }

    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
    return { kind, events }
  }

  /**
  Change the notes of every recorded note and chord (not drum hits) on a
  track, in every scene, the pass being recorded included. Returns what changed, with the
  notes each event had before, so the change can be taken back.
  */
  mapNotes(
    track: number,
    change: (notes: readonly number[]) => number[]
  ): MovedNotes[] {
    const state = this.song.tracks[track]
    if (!state) {
      return []
    }

    const layers = [...state.layers]
    const current = this.recording.get(track)
    if (current) {
      layers.push(current)
    }

    // The other scenes' notes move too, so every scene stays in one key.
    for (const [index, scene] of this.song.scenes.entries()) {
      if (index !== this.song.scene) {
        layers.push(...(scene.layers[track] ?? []))
      }
    }

    const moved: MovedNotes[] = []
    for (const layer of layers) {
      for (const event of layer.events) {
        if (event.notes === undefined) {
          continue
        }

        const notes = change(event.notes)
        if (notes.every((note, index) => note === event.notes![index])) {
          continue
        }

        moved.push({ event, notes: event.notes })
        event.notes = notes
      }
    }

    if (moved.length > 0) {
      this.reschedule()
      this.engine.now({ type: 'allOff', track })
      this.changed()
    }

    return moved
  }

  /**
  Put notes changed by `mapNotes` back as they were.
  */
  restoreNotes(track: number, moved: readonly MovedNotes[]): void {
    for (const { event, notes } of moved) {
      event.notes = [...notes]
    }

    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
  }

  /**
  Clear a track in the scene playing. Returns what Backspace could take back on
  it, for `setLayers` to put back with its layers.
  */
  clearTrack(track: number): UndoSteps {
    this.takenLayers = this.takenLayers.filter((taken) => taken.track !== track)
    const steps = this.notes.forget((note) => note.track === track)
    this.recording.delete(track)
    const state = this.song.tracks[track]
    if (state) {
      state.layers = []
    }

    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
    return steps
  }

  /**
  Put a track's layers back as they were before a clear, or clear them
  again, as Backspace and Ctrl+Y do after \ or |. `steps` are what the clear
  returned: with the notes back, Backspace goes on from where it was.
  */
  setLayers(track: number, layers: Layer[], steps: UndoSteps = []): void {
    const state = this.song.tracks[track]
    if (!state) {
      return
    }

    state.layers = layers
    for (const step of steps) {
      if (step.track === track) {
        this.notes.add(step)
      }
    }

    this.reschedule()
    this.engine.now({ type: 'allOff', track })
    this.changed()
  }

  /**
  Forget the scene's loop entirely: every track and the loop length. Other
  scenes stay as they are. Returns what Backspace could take back.
  */
  clearAll(): UndoSteps {
    this.nextScene = undefined
    this.stop()
    this.recording.clear()
    const steps = this.notes.forget(() => true)
    this.takenLayers = []
    for (const track of this.song.tracks) {
      track.layers = []
    }

    this.song.loopTicks = 0
    this.changed()
    return steps
  }

  /**
  Add events made elsewhere (from a converted recording) as a new layer, so
  undo removes them in one go. Sets the loop length when there's no loop.
  */
  addLayer(track: number, events: RecordedEvent[], loopTicks?: number): void {
    const state = this.song.tracks[track]
    if (!state || events.length === 0) {
      return
    }

    if (loopTicks !== undefined && loopTicks > 0 && !this.hasLoop) {
      this.song.loopTicks = loopTicks
      if (this.state === 'armed') {
        this.state = 'stopped'
      }
    }

    state.layers.push({
      events: events.map((event) => ({ ...event, cycle: -1 })),
    })
    // Something new: what was taken back can no longer come back.
    this.dropTakenLayers()
    this.notes.forget((note) =>
      isEdit(note) ? note.order !== undefined : note.from !== undefined
    )
    this.reschedule()
    this.changed()
  }

  /**
  After a change to what's recorded (quantize, undo, tempo), drop what was
  scheduled ahead and let the next block schedule it again.
  */
  reschedule(): void {
    this.engine.cancel()
    this.scheduledTo = this.engine.frame
  }

  private scheduledTo = 0

  private changed(): void {
    this.onChange?.()
  }

  /**
  Schedule everything in engine frames [from, to).
  */
  private block(from: number, to: number): void {
    const start = Math.max(from, this.scheduledTo)
    this.scheduledTo = to
    if (this.state === 'stopped' || start >= to) {
      return
    }

    this.keepOnBars(start, to)
    let fromTick = this.scheduledTick ?? this.tickAt(start)
    let toTick = Math.max(fromTick, this.tickAt(to))
    if (
      this.nextScene !== undefined &&
      ((this.hasLoop &&
        (this.state === 'playing' || this.state === 'overdub')) ||
        this.state === 'armed')
    ) {
      const bar = Math.ceil(fromTick / BAR_TICKS) * BAR_TICKS
      if (bar < toTick) {
        // Play this scene up to the bar, and the next one from its top.
        this.playSpan(fromTick, bar)
        this.changeScene(this.frameAt(bar))
        fromTick = 0
        toTick = Math.max(0, this.tickAt(to))
      }
    }

    this.scheduledTick = toTick
    this.playSpan(fromTick, toTick)
  }

  /**
  Schedule the clicks and the notes from one tick to another.
  */
  private playSpan(fromTick: number, toTick: number): void {
    if (this.song.metronome || this.state === 'armed') {
      for (const { beat, accent } of beatsBetween(fromTick, toTick, {
        beatsPerBar: BEATS_PER_BAR,
        ticksPerBeat: PPQ,
      })) {
        this.engine.schedule(Math.round(this.frameAt(beat * PPQ)), {
          type: 'click',
          accent,
        })
      }
    }

    if (!this.hasLoop) {
      return
    }

    const loop = this.song.loopTicks
    const cycle = placeInLoop(toTick, loop).pass
    if (this.state === 'overdub' && cycle > this.lastCycle) {
      // A new pass: what was just recorded becomes its own layer.
      this.closeRecording()
    }

    this.lastCycle = cycle

    for (const [index, track] of this.song.tracks.entries()) {
      const layers = track.layers.filter((layer) => !layer.muted)
      const current = this.recording.get(index)
      if (current) {
        layers.push(current)
      }

      for (const layer of layers) {
        for (const event of layer.events) {
          this.scheduleEvent(
            index,
            event,
            { fromTick, toTick, loop },
            track.sound.strum ?? 0
          )
        }
      }
    }
  }

  /**
  With a bar clock: as the next bar line comes up, move it onto the clock's
  bar, so drift between the apps' clocks, or the phase left by a tempo
  change, never builds up. Only where the next bar starts moves; scheduling
  carries on from the tick it reached, so no note plays twice or goes
  missing.
  */
  private keepOnBars(start: number, to: number): void {
    if (!this.barClock) {
      return
    }

    const tick = this.scheduledTick ?? this.tickAt(start)
    const bar = Math.ceil(tick / BAR_TICKS) * BAR_TICKS
    const barFrame = this.frameAt(bar)
    const due =
      this.alignNow ||
      (bar !== this.checkedBar && barFrame < to + this.sampleRate * ALIGN_AHEAD)
    if (!due) {
      return
    }

    this.alignNow = false
    this.checkedBar = bar
    const target = this.barClock.nearestBar(barFrame)
    if (target === undefined) {
      return
    }

    const shift = target - barFrame
    if (
      Math.abs(shift) >= 1 &&
      Math.abs(shift) <= (BAR_TICKS * this.framesPerTick) / 2
    ) {
      this.anchor += shift
    }
  }

  private scheduleEvent(
    track: number,
    event: RecordedEvent,
    {
      fromTick,
      toTick,
      loop,
    }: { fromTick: number; toTick: number; loop: number },
    strum: number
  ): void {
    // With swing, a note plays later than its tick: it is scheduled in the
    // block where it sounds, so a change that reschedules never loses it.
    const swung = swingTick(event.tick, this.song.swing)
    const firstCycle = Math.floor((fromTick - swung) / loop)
    for (let cycle = firstCycle; ; cycle++) {
      const tick = cycle * loop + swung
      if (tick >= toTick) {
        break
      }

      if (tick < fromTick || cycle <= event.cycle) {
        continue
      }

      const frame = Math.round(this.frameAt(tick))
      if (event.pad !== undefined) {
        this.engine.schedule(frame, {
          type: 'hit',
          track,
          pad: event.pad,
          velocity: event.velocity,
        })
        continue
      }

      const offFrame = Math.round(
        this.frameAt(tick + Math.max(event.length, 6))
      )
      const strumFrames = Math.round(strum * this.sampleRate)
      for (const [index, note] of (event.notes ?? []).entries()) {
        const onFrame = frame + index * strumFrames
        this.engine.schedule(onFrame, {
          type: 'noteOn',
          track,
          note,
          velocity: event.velocity,
        })
        // Never before the note's own start: a short strummed chord would
        // otherwise leave its later notes ringing on every pass.
        this.engine.schedule(Math.max(offFrame - 1, onFrame), {
          type: 'noteOff',
          track,
          note,
        })
      }
    }
  }
}
