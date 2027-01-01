import fs from 'node:fs'
import path from 'node:path'
import { setImmediate } from 'node:timers'
import { isDeepStrictEqual } from 'node:util'
import { playKey } from '@gfargo/tsoundkit/scales'
import type { JamButton } from '@gfargo/tsoundkit/jam'
import { MessageBoard, NOTICE_MS } from '@gfargo/tsoundkit/messages'
import { SNAP_GRID } from '@gfargo/tsoundkit/looper'
import { NoteEditor, type NoteEditKey } from '@gfargo/tsoundkit/note-edit'
import { nextQuantize } from '@gfargo/tsoundkit/quantize'
import { barWait } from '@gfargo/tsoundkit/sync'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import { DEFAULT_UNDO_STEPS, UndoHistory } from '@gfargo/tsoundkit/undo'
import type { AudioOutput } from '../audio/output.js'
import { PADS, type PadId } from '../drums/pads.js'
import { Engine } from '../engine/engine.js'
import { cloneSound, TRACK_KINDS, type Sound } from '../engine/patch.js'
import {
  keyName,
  keyOfScale,
  moveToKey,
  noteName,
  SCALE_MODES,
  usesFlats,
  type Key,
} from '../music/theory.js'
import { drumSounds } from '../sounds/drums.js'
import {
  freeUnusedSets,
  isSetReady,
  loadSet,
  loadSongSets,
  noteSamples,
  preloadSet,
  setPreview,
  type SetWorker,
} from '../sounds/sets.js'
import {
  loadSongSampleKits,
  saveUserKit,
  soundsFor,
} from '../sounds/user-kits.js'
import {
  Looper,
  type HeldRecording,
  type MovedNotes,
  type TrackEdit,
  type UndoSteps,
} from '../song/looper.js'
import {
  clampSwing,
  copyScene,
  MAX_SCENES,
  MIN_SWING,
  MAX_TEMPO,
  MIN_TEMPO,
  DEFAULT_QUANTIZE,
  hasNotes,
  loadSong,
  newSong,
  newTrack,
  saveSong,
  sceneAt,
  serializeSong,
  songFile,
  songsDirectory,
  storeScene,
  type Layer,
  type Quantize,
  type RecordedEvent,
  type Scene,
  type Song,
} from '../song/song.js'
import { bounceWav, exportMidi, exportScene } from './export.js'
import { keyAt, playForKey, playForNote, type Played } from './layout.js'
import { TrackNotes } from './track-notes.js'
import { notesToWarm, warmNotes } from './warm.js'

type HeldKey = {
  track: number
  played: Played
  recording: HeldRecording | undefined
  // The frame each note starts on; a strum spreads them out.
  onFrames: number[]
  /**
  Held on a MIDI keyboard, rather than a letter key.
  */
  midi: boolean
  /**
  Its key is up, and only the sustain pedal holds it.
  */
  sustained: boolean
}

/**
A key change, kept so it can be taken back: the key before, the notes it
moved on each track, and whether notes followed the key, so notes recorded
after it go back too.
*/
type KeyChange = {
  key: Key
  moved: Array<{ track: number; notes: MovedNotes[] }>
  followed: boolean
}

/**
A change to the song's scenes, kept so it can be taken back: a scene added
(with how it looked, so one recorded into since is kept), or one deleted.
*/
type SceneEdit =
  | { kind: 'add'; index: number; made: string }
  | { kind: 'delete'; index: number; scene: Scene }

/**
How a scene reads for telling whether it changed: everything but the pass
each note was recorded in, which moves as the loop plays.
*/
/**
The highest MIDI note, and how long a note picked for editing plays.
*/
const HIGHEST_MIDI = 127
const HEAR_SECONDS = 0.3

/**
What taking back an edit made on the piano roll did.
*/
const uneditedText = ({ kind, events }: TrackEdit): string => {
  const notes = notesText(events.length)
  switch (kind) {
    case 'removed': {
      return `Brought back ${notes} you removed`
    }

    case 'copied': {
      return `Took back ${notes} you copied`
    }

    case 'snapped':
    case 'edited': {
      return `Put ${notes} back as ${events.length === 1 ? 'it was' : 'they were'} before the edit`
    }
  }
}

const notesText = (count: number): string =>
  count === 1 ? '1 note' : `${count} notes`

const sceneText = (scene: Scene): string =>
  JSON.stringify(scene, (key, value: unknown) =>
    key === 'cycle' ? undefined : value
  )

export const DEFAULT_VELOCITY = 0.8
/**
How long an ordinary message stays on screen, in milliseconds: the shared
`MessageBoard`'s, the same in every app.
*/
export const MESSAGE_TIME = NOTICE_MS
export const ACCENT_VELOCITY = 1

/**
The instrument as the screen sees it: four tracks, the looper and every
action a key can take. The screen only draws; this does the work.
*/
/**
A clear Backspace can take back: the layers it cleared, from which scene,
and for | the loop length.
*/
type Cleared = {
  scene: number
  /**
  What Backspace could take back before the clear.
  */
  steps: UndoSteps
} & (
  | { kind: 'track'; track: number; layers: Layer[] }
  | { kind: 'all'; layers: Layer[][]; loopTicks: number }
)

/**
Whether `sound` differs from the kit or set it was picked as. A sound with
nothing to compare with, such as a kit from --samples, isn't edited.
*/
export const soundEdited = (sound: Sound, saved: Sound | undefined): boolean =>
  saved !== undefined && !isDeepStrictEqual(asSaved(sound), asSaved(saved))

/**
A sound as a song file keeps it, so a setting left out and one set to
undefined compare the same.
*/
// eslint-disable-next-line unicorn/prefer-structured-clone -- The JSON round trip drops undefined, which a clone keeps.
const asSaved = (sound: Sound): unknown => JSON.parse(JSON.stringify(sound))

export class Band {
  private shareKey = (name: string): void => {
    playKey.set(name)
  }

  song: Song
  engine: Engine
  looper: Looper
  /**
  The track the keys play.
  */
  track = 0
  /**
  The last thing played on each track, for the screen.
  */
  lastPlayed: Array<string | undefined> = [
    undefined,
    undefined,
    undefined,
    undefined,
  ]

  /**
  The file the song was opened from, if it wasn't a new jam. Saving goes back
  there, so a song opened from ./x.json stays in ./x.json.
  */
  file: string | undefined
  /**
  The message line: tSoundKit's shared board, as every app has. Notices
  fade after `messageTime`, problems stay with "!" until Esc or until they
  come right, and news given with `wait` queues behind the notice showing.
  The screen draws it with `useMessages`; `say`, `news` and `problem` are
  the band's words for it.
  */
  readonly messages: MessageBoard
  /**
  How long an ordinary message stays, in milliseconds (0: until the next).
  */
  readonly messageTime: number
  private readonly worker: SetWorker | undefined
  /**
  The set being read for , or . , cancelled by the next press.
  */
  private reading: AbortController | undefined
  /**
  Where , and . step from while a set is read: the sound on its way.
  */
  private steppingTo: { track: number; name: string } | undefined
  output: AudioOutput | undefined
  onChange?: () => void
  /**
  Called when the tempo changes here (a key, a tap, a song opened), not when
  another app changed it: with `--sync`, it goes to the other apps.
  */
  onTempo?: (tempo: number) => void
  /**
  Called when the player picks a grid, so new songs can start on it.
  */
  onQuantize?: (quantize: Quantize) => void
  /**
  The grid for a song opened here that doesn't name its own: the one in the
  settings file.
  */
  defaultQuantize: Quantize = DEFAULT_QUANTIZE
  /**
  Where exports from inside tBand go. Default: the folder tBand was started
  in.
  */
  exportFolder: string | undefined
  private readonly held = new Map<string, HeldKey>()
  /**
  The other app in the jam that the MIDI controller plays now, if one does.
  */
  playingOn: string | undefined
  /**
  Whether the MIDI keyboard's sustain pedal is down.
  */
  private pedalDown = false
  private readonly watchers = new Set<() => void>()
  private readonly loadWatchers = new Set<() => void>()
  private previousChord: number[] | undefined
  private readonly tapTempo = new TapTempo({ min: MIN_TEMPO, max: MAX_TEMPO })
  /**
  Wakes the band's watchers when the notice fades, as the board fades it
  lazily.
  */
  private fadeTimer: ReturnType<typeof setTimeout> | undefined
  /**
  The last notice `say` put up, while the board may still hold it, so
  `unsay` can take it down even from under a newer problem.
  */
  private lastSaid: string | undefined
  private readonly keyChanges = new UndoHistory<KeyChange>(DEFAULT_UNDO_STEPS)
  private readonly sceneEdits = new UndoHistory<SceneEdit>(DEFAULT_UNDO_STEPS)
  /**
  Counts the warm-ups started, so a newer one stops the one before.
  */
  private warmUps = 0
  /**
  Counts the set previews asked for, so a newer one, or a stop, drops one
  still waiting to play.
  */
  private previews = 0
  /**
  The selected track's loop on the piano roll, and what edits it there.
  */
  readonly notes: TrackNotes
  readonly editor: NoteEditor

  constructor(
    readonly sampleRate: number,
    song: Song = newSong(),
    {
      undoNotes,
      messageTime = MESSAGE_TIME,
      worker,
    }: {
      /**
      How many recorded notes Backspace can take back (`--undo`).
      */
      undoNotes?: number
      /**
      Reads slice sets off the main thread as , and . reach them, so the
      sound never waits on one. Without it a set is read on the key press.
      */
      worker?: SetWorker
      /**
      How long an ordinary message stays, in milliseconds.
      */
      messageTime?: number
    } = {}
  ) {
    this.song = song
    this.messageTime = messageTime
    this.messages = new MessageBoard({
      noticeMs: messageTime > 0 ? messageTime : Infinity,
    })
    this.messages.subscribe(() => {
      this.watchFade()
      this.changed()
    })
    this.worker = worker
    this.engine = new Engine(
      song.tracks.map((track) => track.sound),
      sampleRate,
      drumSounds,
      song.tempo
    )
    this.engine.playSetsFrom(noteSamples)
    this.looper = new Looper(song, this.engine, sampleRate, undoNotes)
    this.notes = new TrackNotes(this.looper, () => this.track)
    this.editor = this.makeEditor()
    this.looper.onChange = () => {
      // Once the scene that waited has started, its word has done its job.
      if (
        this.sceneWaitText !== undefined &&
        this.looper.nextScene === undefined
      ) {
        this.unsay(this.sceneWaitText)
        this.sceneWaitText = undefined
      }

      this.changed()
    }

    for (let index = 0; index < song.tracks.length; index++) {
      this.origins[index] = this.savedSound(index)
      this.syncTrack(index)
    }

    this.warmSets()
  }

  /**
  The engine frame the player hears now (or the next frame, with no output).
  */
  heard(): number {
    return this.output?.heardFrame() ?? this.engine.frame
  }

  /**
  What play waits for while it waits for the other apps' next bar
  (`--sync`), in tSoundKit's words so it reads the same in every app:
  "starts on the next bar, in 3 beats", or the longest wording that fits in
  `room`, down to "in 3". Nothing once the first downbeat is heard, or when
  play starts on its own time.
  */
  playWait(room = Infinity, heard = this.heard()): string | undefined {
    const startsAt = this.looper.startsAt(heard)
    return startsAt === undefined
      ? undefined
      : barWait({
          startsAt: startsAt / this.sampleRate,
          now: heard / this.sampleRate,
          tempo: this.song.tempo,
          room,
        })
  }

  /**
  The engine frame a key played now starts on: a fixed time after the press,
  so fast playing keeps its rhythm. The next frame to render would land it
  anywhere in a 5 ms window.
  */
  private liveFrame(): number {
    return this.output?.playFrame() ?? this.engine.frame
  }

  changed(): void {
    this.onChange?.()
    for (const watcher of this.watchers) {
      watcher()
    }
  }

  /**
  Call `watcher` on every change as well as the screen's listener, until the
  returned function is called.
  */
  watch(watcher: () => void): () => void {
    this.watchers.add(watcher)
    return () => {
      this.watchers.delete(watcher)
    }
  }

  /**
  Call `watcher` each time another song is loaded in place of this one,
  until the returned function is called.
  */
  watchLoads(watcher: () => void): () => void {
    this.loadWatchers.add(watcher)
    return () => {
      this.loadWatchers.delete(watcher)
    }
  }

  /**
  Call `listener` on every change, until the returned function is called.
  */
  listen(listener: () => void): () => void {
    this.onChange = listener
    return () => {
      if (this.onChange === listener) {
        this.onChange = undefined
      }
    }
  }

  /**
  The notice on the message line now, or nothing: none up, it has faded,
  or a newer problem shows over it.
  */
  get message(): string | undefined {
    const shown = this.messages.current()
    return shown?.kind === 'notice' ? shown.text : undefined
  }

  /**
  Show a message under the panel, a notice on the shared board. It fades
  after `messageTime`, unless a newer one took its place; with `stay`, it
  is a lasting notice that stays until the next one, for news that holds
  until something changes (no sound, a bounce under way, a clear waiting
  for its second press). `undefined` takes the notice down now.
  */
  say(message: string | undefined, { stay = false } = {}): void {
    this.lastSaid = message
    if (message === undefined) {
      this.messages.clearNotice()
    } else {
      this.messages.notice(message, { lasting: stay })
    }
  }

  /**
  Take `message` down if it is still the notice up, and leave a newer one
  alone: a question whose second press won't come, a word whose moment has
  passed.
  */
  unsay(message: string): void {
    const shown = this.messages.current()
    const up =
      shown?.kind === 'notice'
        ? shown.text === message
        : // Under a problem: still the one `say` put up last.
          this.lastSaid === message
    if (up) {
      this.say(undefined)
    }
  }

  /**
  News that can wait: shown now when no message is up, else after the one
  showing has cleared, so an app joining the band never replaces a word the
  player is reading.
  */
  news(message: string): void {
    this.messages.notice(message, { wait: true })
  }

  /**
  Wake the watchers a moment after the notice fades, so they draw it gone
  (and the news waiting for it) without a frame of their own.
  */
  private watchFade(): void {
    clearTimeout(this.fadeTimer)
    this.fadeTimer = undefined
    const due = this.messages.nextChange()
    if (due === undefined) {
      return
    }

    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = undefined
      this.watchFade()
      this.changed()
    }, due + 1)
    // A message waiting to clear never keeps tBand from quitting.
    this.fadeTimer.unref()
  }

  /**
  Something wrong that stays until Esc hides it or it comes right (`id`):
  no sound, a song that can't be saved, a settings file that can't be
  read. It shows with "!" until a newer message is given, and the help
  lists the ones still standing.
  */
  problem(text: string, { id = text }: { id?: string } = {}): void {
    this.messages.problem(text, { id })
  }

  /**
  The problem `id` has come right.
  */
  resolve(id: string): void {
    this.messages.resolve(id)
  }

  /**
  Esc: hide the problems showing. Returns whether there were any. A notice
  showing stays: Esc says "Silenced" over it.
  */
  dismissProblems(): boolean {
    return (
      this.messages.problems.some(({ dismissed }) => !dismissed) &&
      this.messages.dismiss()
    )
  }

  /**
  The problems still standing, for the help: "! No sound: …".
  */
  recallProblems(): string[] {
    return this.messages.recall()
  }

  /**
  The problem the message line shows, when no newer message is up.
  */
  shownProblem(): string | undefined {
    const shown = this.messages.current()
    return shown?.kind === 'problem' ? shown.text : undefined
  }

  /**
  Hear of a key picked here while the jam is in one, to tell the other apps.
  */
  onShareKey(share: (name: string) => void): void {
    this.shareKey = share
  }

  get trackState() {
    return this.song.tracks[this.track]!
  }

  /**
  Push a track's settings (sound, mute, macros) to the engine.
  */
  syncTrack(index: number): void {
    const state = this.song.tracks[index]
    const channel = this.engine.tracks[index]
    if (!state || !channel) {
      return
    }

    channel.setSound(state.sound)
    this.edits[index] = soundEdited(state.sound, this.origins[index])
    // A set no track plays any more, such as one passed over with , and .,
    // is let go.
    freeUnusedSets(this.song.tracks.map((track) => track.sound))
    channel.muted = state.muted
    channel.soloed = state.soloed
    channel.tone = state.tone
    channel.space = state.space
  }

  // Playing

  keyDown(key: string, velocity = DEFAULT_VELOCITY): boolean {
    const lower = key.toLowerCase()
    if (this.held.has(lower)) {
      return true
    }

    const state = this.trackState
    const played = playForKey(
      state.sound.kind,
      lower,
      { key: this.song.key, scale: this.song.scale, octave: state.octave },
      this.previousChord
    )
    if (!played) {
      return false
    }

    this.strike(lower, played, velocity)
    return true
  }

  /**
  A key struck on a MIDI keyboard or a pad: `key` tells it from every other,
  and `velocity` is MIDI's, 1 to 127. The selected track plays the note
  itself, or on drums the pad General MIDI gives it; with `drums`, the drums
  track plays it whichever is selected. Returns what it played, or undefined
  for a note with no pad.
  */
  noteOn(
    key: string,
    note: number,
    velocity: number,
    { drums = false } = {}
  ): Played | undefined {
    const track = drums ? TRACK_KINDS.indexOf('drums') : this.track
    const { kind } = this.song.tracks[track]!.sound
    const played = playForNote(kind, note, this.song.key)
    if (played === undefined) {
      this.say(
        `No drum pad on ${noteName(note, usesFlats(this.song.key))} (MIDI note ${note})`
      )
      return undefined
    }

    this.strike(key, played, velocity / 127, { track, midi: true })
    return played
  }

  /**
  A MIDI key let go: its note ends on the track it started on, or rings on
  until the sustain pedal comes up.
  */
  noteOff(key: string): void {
    const held = this.held.get(key)
    if (held === undefined) {
      return
    }

    if (this.pedalDown) {
      held.sustained = true
      return
    }

    this.keyUp(key)
    this.changed()
  }

  /**
  The MIDI keyboard's sustain pedal. It holds that keyboard's notes, not the
  letter keys'.
  */
  pedal(down: boolean): void {
    this.pedalDown = down
    if (down) {
      return
    }

    for (const [key, { sustained }] of this.held) {
      if (sustained) {
        this.keyUp(key)
      }
    }

    this.changed()
  }

  /**
  The MIDI keyboard's pitch wheel, in semitones: it bends the notes that
  keyboard plays. The loop and the letter keys stay on pitch.
  */
  bend(semitones: number): void {
    this.engine.bend(semitones)
  }

  /**
  Play a key on a track, the selected one unless given, hold it, and record
  it.
  */
  private strike(
    key: string,
    played: Played,
    velocity: number,
    { track = this.track, midi = false } = {}
  ): void {
    const { sound } = this.song.tracks[track]!
    const heard = this.heard()
    const start = this.liveFrame()
    // Struck again while the pedal still held it.
    this.keyUp(key, start)
    let recording: HeldRecording | undefined
    if (played.kind === 'pad') {
      this.engine.schedule(start, {
        type: 'hit',
        track,
        pad: played.pad,
        velocity,
      })
      recording = this.looper.noteStart(
        track,
        { pad: played.pad, velocity },
        heard
      )
    } else {
      if (!midi && sound.kind === 'chords') {
        this.previousChord = played.notes
        // A new chord replaces the one still ringing from another key. Its
        // notes stop on the new chord's frame, queued first, so the notes
        // both chords share keep ringing. Notes held on a MIDI keyboard are
        // the player's to let go.
        for (const [other, held] of this.held) {
          if (!held.midi && held.track === track) {
            this.keyUp(other, start)
          }
        }
      }

      const strum = Math.round((sound.strum ?? 0) * this.sampleRate)
      const onFrames: number[] = []
      // What is recorded shares the loop's voice, to sound as it will there.
      const solo = !this.looper.recordingNow
      for (const [index, note] of played.notes.entries()) {
        const frame = start + index * strum
        onFrames.push(frame)
        this.engine.schedule(frame, {
          type: 'noteOn',
          track,
          note,
          velocity,
          ...(midi && { bends: true }),
          solo,
        })
      }

      recording = this.looper.noteStart(
        track,
        { notes: played.notes, velocity },
        heard
      )
      this.held.set(key, {
        track,
        played,
        recording,
        onFrames,
        midi,
        sustained: false,
      })
    }

    this.lastPlayed[track] = played.label
    this.changed()
  }

  /**
  Let go of a key. `at` is the engine frame its notes stop on; by default the
  frame a key played now would start on.
  */
  keyUp(key: string, at?: number): void {
    const id = this.held.has(key) ? key : key.toLowerCase()
    const held = this.held.get(id)
    if (!held) {
      return
    }

    this.held.delete(id)
    if (held.played.kind === 'notes') {
      // A note still waiting for its strum is let go right after it starts,
      // not before, or it would ring until something stops every note.
      const end = at ?? this.liveFrame()
      for (const [index, note] of held.played.notes.entries()) {
        const frame = Math.max(held.onFrames[index] ?? end, end)
        if (!this.passOn(held.track, note, frame)) {
          this.engine.schedule(frame, {
            type: 'noteOff',
            track: held.track,
            note,
            solo: true,
          })
        }
      }
    }

    this.looper.noteEnd(held.recording, this.heard())
  }

  /**
  Whether another key still holds this note on its track, as the letters and
  a MIDI keyboard can both play it: the note then ends with that key, no
  sooner than `frame`, where this one would have ended it.
  */
  private passOn(track: number, note: number, frame: number): boolean {
    for (const { track: other, played, onFrames } of this.held.values()) {
      const at =
        other === track && played.kind === 'notes'
          ? played.notes.indexOf(note)
          : -1
      if (at !== -1) {
        onFrames[at] = Math.max(onFrames[at] ?? frame, frame)
        return true
      }
    }

    return false
  }

  /**
  Let go of every key, the MIDI keyboard's and the notes its pedal holds
  too. With `pedal`, the pedal counts as up until it is pressed again.
  */
  releaseAll({ pedal = false } = {}): void {
    if (pedal) {
      this.pedalDown = false
      this.engine.bend(0)
    }

    // A Map's iterator copes with keys deleted along the way.
    for (const key of this.held.keys()) {
      this.keyUp(key)
    }
  }

  /**
  Let go of the letter keys only, for a change to what they play or where.
  A MIDI key plays the same note whatever they are set to, and ends on its
  own, so it rings on through play and a change of scene.
  */
  private releaseLetters(): void {
    for (const [key, { midi }] of this.held) {
      if (!midi) {
        this.keyUp(key)
      }
    }
  }

  /**
  Let go of the letter keys, and of the MIDI notes on the selected track, for
  a change to its sound. MIDI notes on the other tracks ring on.
  */
  private releaseTrack(): void {
    for (const [key, { midi, track }] of this.held) {
      if (!midi || track === this.track) {
        this.keyUp(key)
      }
    }
  }

  /**
  Keys held now, for lighting them up.
  */
  heldKeys(): Iterable<string> {
    return this.held.keys()
  }

  /**
  The notes held on the selected track's keys right now.
  */
  heldNotes(): Set<number> {
    const notes = new Set<number>()
    for (const { track, played } of this.held.values()) {
      if (track === this.track && played.kind === 'notes') {
        for (const note of played.notes) {
          notes.add(note)
        }
      }
    }

    return notes
  }

  private makeEditor(): NoteEditor {
    const isDrums = () => this.trackState.sound.kind === 'drums'
    const { notes } = this
    const highest = () =>
      isDrums()
        ? PADS.length - 1
        : HIGHEST_MIDI - notes.widest(this.editor.pickedNotes)
    return new NoteEditor(notes, {
      lowest: 0,
      // A chord goes up as far as its highest note can.
      get highest() {
        return highest()
      },
      label: (midi) => (isDrums() ? (PADS[midi]?.name ?? '') : noteName(midi)),
      name: (note) => this.eventName(notes.eventsOf([note])[0]!),
      hear: (note) => {
        this.hearEvent(notes.eventsOf([note])[0]!)
      },
    })
  }

  /**
  Ctrl+E edits the selected track's notes on the piano roll, or stops.
  */
  editNotes(): void {
    this.say(this.editor.toggle())
  }

  /**
  A key while notes are edited. Whether the editor took it.
  */
  editKey(key: NoteEditKey): boolean {
    const result = this.editor.press(key)
    if (result === 'other') {
      return false
    }

    if (result.say === undefined) {
      this.changed()
    } else {
      this.say(result.say)
    }

    return true
  }

  /**
  Play a recorded note, chord or hit once, as the loop does.
  */
  private hearEvent({ notes = [], pad, velocity }: RecordedEvent): void {
    const { engine, track } = this
    if (pad !== undefined) {
      engine.now({ type: 'hit', track, pad, velocity })
      return
    }

    for (const note of notes) {
      engine.now({ type: 'noteOn', track, note, velocity, solo: true })
      engine.schedule(
        engine.frame + Math.round(HEAR_SECONDS * this.sampleRate),
        { type: 'noteOff', track, note, solo: true }
      )
    }
  }

  /**
  Play a drum pad from the screen (the Sound screen's audition).
  */
  audition(pad: PadId = 'kick'): void {
    const { kind } = this.trackState.sound
    if (kind === 'drums') {
      this.engine.now({
        type: 'hit',
        track: this.track,
        pad,
        velocity: 0.9,
      })
      return
    }

    const played = playForKey(kind, keyAt('z'), {
      key: this.song.key,
      scale: this.song.scale,
      octave: this.trackState.octave,
    })
    if (played?.kind === 'notes') {
      for (const note of played.notes) {
        this.engine.now({
          type: 'noteOn',
          track: this.track,
          note,
          velocity: 0.8,
          solo: true,
        })
        this.engine.schedule(
          this.engine.frame + Math.round(this.sampleRate * 0.4),
          { type: 'noteOff', track: this.track, note, solo: true }
        )
      }
    }
  }

  // Tracks

  selectTrack(index: number): void {
    if (index < 0 || index >= this.song.tracks.length || index === this.track) {
      return
    }

    this.releaseLetters()
    this.stopPreview()
    this.track = index
    this.looper.recordTrack = index
    this.previousChord = undefined
    this.changed()
  }

  /**
  Kits for the current track: built-in, then the user's own.
  */
  sounds(): Sound[] {
    return soundsFor(this.trackState.sound.kind)
  }

  /**
  The sound this track's sound started as: the built-in or saved kit of the
  same name, for putting a setting back. Undefined when there's none, as
  for a kit made from --samples.
  */
  savedSound(index = this.track): Sound | undefined {
    const { name, kind } = this.song.tracks[index]?.sound ?? {}
    // A saved kit of the same name is the newer one.
    return kind === undefined
      ? undefined
      : soundsFor(kind).findLast((sound) => sound.name === name)
  }

  /**
  Whether a track's sound has been changed on the Sound screen since it
  was picked: it no longer matches the kit or set of its name.
  */
  isEdited(index = this.track): boolean {
    return this.edits[index] ?? false
  }

  /**
  A track's sound's name as the screens write it: with * once it's edited.
  */
  soundName(index = this.track): string {
    const name = this.song.tracks[index]?.sound.name ?? ''
    return this.isEdited(index) ? `${name}*` : name
  }

  /**
  , and . step to the next kit or set at once. When the sound they leave
  was edited, it is kept, the message says what went, and Ctrl+Y brings it
  back.
  */
  stepSound(direction: 1 | -1): void {
    const { worker, track } = this
    const from =
      this.steppingTo?.track === track ? this.steppingTo.name : undefined
    const list = this.sounds()
    const at = list.findIndex(
      (sound) => sound.name === (from ?? this.trackState.sound.name)
    )
    // The next few, in case the first can't be played.
    const ahead = Array.from(
      { length: Math.min(4, list.length - 1) },
      (_, step) =>
        list[
          (((at + direction * (step + 1)) % list.length) + list.length) %
            list.length
        ]!
    )
    const unread = ahead.filter((sound) => !isSetReady(sound, this.sampleRate))
    // Only waits when the sound it lands on first has to be read.
    if (worker === undefined || isSetReady(ahead[0]!, this.sampleRate)) {
      // A set still being read for an earlier press is passed by.
      this.reading?.abort()
      this.reading = undefined
      this.steppingTo = undefined
      this.stepSoundNow(direction, from)
      return
    }

    // The track keeps its sound until the set is read; pressing again
    // steps on from the one on its way, and cancels this read.
    this.reading?.abort()
    const reading = new AbortController()
    this.reading = reading
    this.steppingTo = { track, name: ahead[0]!.name }
    this.say(`${this.trackLabel(track)}: reading ${ahead[0]!.name}…`)
    void (async () => {
      for (const sound of unread) {
        // eslint-disable-next-line no-await-in-loop -- one set at a time
        await preloadSet(sound, this.sampleRate, worker, reading.signal)
      }

      if (reading.signal.aborted) {
        return
      }

      this.reading = undefined
      this.steppingTo = undefined
      if (this.track === track) {
        this.stepSoundNow(direction, from)
      }
    })()
  }

  private stepSoundNow(direction: 1 | -1, from?: string): void {
    const { track } = this
    const edited = this.isEdited() ? this.trackState.sound : undefined
    const origin = this.origins[track]
    this.step(direction, from)
    const now = this.trackState.sound
    if (edited === undefined || now === edited) {
      return
    }

    this.replaced[track] = { edited, by: now, origin: origin! }
    this.say(
      `${this.trackLabel(track)}: ${now.name}, in place of your edited ${edited.name} (Ctrl+Y brings it back)`
    )
  }

  /**
  Ctrl+Y after , or . left an edited sound: put it back, as it was. Returns
  false when there is none to bring back, or the track's sound has changed
  since.
  */
  bringBackEdited(): boolean {
    const { track } = this
    const replaced = this.replaced[track]
    this.replaced[track] = undefined
    if (this.trackState.sound !== replaced?.by) {
      return false
    }

    this.releaseTrack()
    this.stopPreview()
    this.trackState.sound = replaced.edited
    this.origins[track] = replaced.origin
    this.syncTrack(track)
    this.warmSets()
    this.say(
      `${this.trackLabel(track)}: your edited ${replaced.edited.name} is back`
    )
    return true
  }

  private step(direction: 1 | -1, from = this.trackState.sound.name): void {
    const list = this.sounds()
    const current = list.findIndex((sound) => sound.name === from)
    // A set that can't be played, such as one whose slices are gone, is
    // stepped over, so the next press doesn't land on it again.
    const before = this.trackState.sound
    for (let step = 1; step < list.length; step++) {
      const at = (current + direction * step) % list.length
      this.setSound(list[(at + list.length) % list.length]!)
      if (this.trackState.sound !== before) {
        this.previewSet()
        return
      }
    }
  }

  /**
  As , and . land on a slice set, play a taste of it (see setPreview) in
  place of the one before, so you hear a set as you pass it; landing on any
  other sound just stops the one before. It plays once the keys that came
  in together are handled, and not at all if the sound changed meanwhile,
  so holding , or . doesn't pile previews up. A set with nothing to play
  stays quiet.

  The preview plays on the track, through its effects and level, so it
  sounds as the set will once picked. A track that isn't heard, muted or
  with another track soloed, plays no preview, and the message says why.
  */
  private previewSet(): void {
    this.stopPreview()
    const preview = this.previews
    const { sound } = this.trackState
    if (sound.sampleSet === undefined) {
      return
    }

    const unheard = this.unheardBecause(this.track)
    if (unheard !== undefined) {
      this.say(`${this.message ?? sound.name}; ${unheard}, so no preview`)
      return
    }

    const { track } = this
    setImmediate(() => {
      if (preview !== this.previews || this.trackState.sound !== sound) {
        return
      }

      const audio = setPreview(sound, this.sampleRate)
      if (audio !== undefined) {
        this.engine.now({ type: 'preview', track, sound: audio })
      }
    })
  }

  /**
  Why a track can't be heard now, or undefined when it can: muted, or
  another track soloed.
  */
  private unheardBecause(index: number): string | undefined {
    const { tracks } = this.song
    if (tracks[index]?.muted) {
      return 'muted'
    }

    // Another track soloed, this one not.
    const soloed = tracks.findIndex((track) => track.soloed)
    return soloed === -1 || tracks[index]?.soloed
      ? undefined
      : `${this.trackLabel(soloed)} is soloed`
  }

  /**
  Fade out a set preview playing, and drop one waiting to play.
  */
  stopPreview(): void {
    this.previews++
    this.engine.now({ type: 'preview' })
  }

  setSound(sound: Sound): void {
    this.releaseTrack()
    const next = cloneSound(sound)
    const label = this.trackLabel(this.track)
    // A slice set is read from its folder each time it's picked, so a set
    // cut again in tSampler plays as it is now.
    let problems: string[] = []
    if (next.sampleSet !== undefined) {
      const result = loadSet(next, this.sampleRate)
      if (!result.loaded) {
        this.say(`${label} can't play ${sound.name}: ${result.problems[0]}`)
        return
      }

      problems = result.problems
    }

    this.trackState.sound = next
    this.origins[this.track] = cloneSound(sound)
    this.syncTrack(this.track)
    this.warmSets()
    this.say(
      [
        `${label}: ${sound.name}`,
        ...problems.map((problem) => `skipped ${problem}`),
      ].join('; ')
    )
  }

  /**
  Pitch the notes each track's recorded parts play from its slice set ahead
  of time, a few at a time between other work, so the first time a note
  plays the engine doesn't pitch it in the middle of making the sound. A
  track whose sound changes meanwhile is left alone, and the next warm-up
  stops this one.
  */
  private warmSets(): void {
    const warmUp = ++this.warmUps
    warmNotes(notesToWarm(this.song), this, () => warmUp === this.warmUps)
  }

  /**
  After an edit on the Sound screen.
  */
  soundEdited(): void {
    this.syncTrack(this.track)
    this.changed()
  }

  saveKit(name: string): string {
    const sound = { ...cloneSound(this.trackState.sound), name }
    this.trackState.sound = sound
    const file = saveUserKit(sound)
    this.origins[this.track] = cloneSound(sound)
    this.syncTrack(this.track)
    this.say(`Saved kit "${name}"`)
    return file
  }

  trackLabel(index: number): string {
    const kind = TRACK_KINDS[index] ?? 'drums'
    return `${kind[0]!.toUpperCase()}${kind.slice(1)}`
  }

  toggleMute(index = this.track): void {
    const state = this.song.tracks[index]!
    state.muted = !state.muted
    this.syncTrack(index)
    this.changed()
  }

  toggleSolo(index = this.track): void {
    const state = this.song.tracks[index]!
    state.soloed = !state.soloed
    this.syncTrack(index)
    this.changed()
  }

  setMacro(which: 'tone' | 'space', value: number): void {
    const state = this.trackState
    state[which] = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100
    this.syncTrack(this.track)
    this.changed()
  }

  shiftOctave(direction: 1 | -1): void {
    const state = this.trackState
    if (state.sound.kind === 'drums') {
      return
    }

    this.releaseLetters()
    state.octave = Math.min(2, Math.max(-2, state.octave + direction))
    this.say(`Octave ${state.octave > 0 ? '+' : ''}${state.octave}`)
  }

  // Song settings

  /**
  Set the tempo. One that came from another app (`remote`) is kept exactly
  as it came and isn't passed back.
  */
  setTempo(tempo: number, { remote = false } = {}): void {
    this.looper.setTempo(tempo, { exact: remote })
    if (!remote) {
      this.onTempo?.(this.song.tempo)
    }

    this.changed()
  }

  /**
  Tap the beat to set the tempo: it follows the last few taps, and a pause
  of a few seconds starts over, as in tPiano and tDrums.
  */
  tap(): void {
    const tempo = this.tapTempo.tap(this.heard() / this.sampleRate)
    if (tempo === undefined) {
      this.say('Tap again to set the tempo')
      return
    }

    this.setTempo(tempo)
    this.say(`Tempo ${this.song.tempo}`)
  }

  /**
  Swing the off-beat sixteenths by this much, from MIN_SWING (straight) to
  MAX_SWING. What's recorded stays where it was played; only playback moves.
  */
  setSwing(swing: number): void {
    this.song.swing = clampSwing(Math.round(swing))
    this.looper.reschedule()
    this.say(
      this.song.swing === MIN_SWING
        ? 'Swing off: straight sixteenths'
        : `Swing ${this.song.swing}%`
    )
    this.changed()
  }

  toggleMetronome(): void {
    this.song.metronome = !this.song.metronome
    this.say(`Metronome ${this.song.metronome ? 'on' : 'off'}`)
  }

  /**
  Snap what's recorded from now on to the next grid (`step` -1: the one
  before). The choice is kept for new songs too.
  */
  cycleQuantize(step = 1): void {
    this.moveGrid(step)
    this.say(`Quantize ${this.song.quantize}`)
    this.onQuantize?.(this.song.quantize)
  }

  /**
  Quantise held on a controller: the next grid. Straight after a snap this
  track is snapped to that one instead.
  */
  holdQuantize(): void {
    this.uncleared = undefined
    if (this.looper.undoEdit(this.track, 'snapped') === undefined) {
      this.cycleQuantize()
      return
    }

    this.moveGrid(1)
    const { quantize } = this.song
    const snapped = this.looper.snapTrack(this.track)
    this.say(
      snapped.result === 'snapped'
        ? `Snapped ${notesText(snapped.moved)} to ${quantize}`
        : quantize === 'off'
          ? 'Quantize off: the notes are back where you played them'
          : `Every note on this track is on the ${quantize} grid already`
    )
    // Last, so that what went wrong in keeping it is what shows.
    this.onQuantize?.(quantize)
  }

  private moveGrid(step: number): void {
    this.song.quantize = nextQuantize(this.song.quantize, step)
    this.defaultQuantize = this.song.quantize
  }

  cycleScale(): void {
    this.releaseLetters()
    const index = SCALE_MODES.indexOf(this.song.scale)
    this.song.scale = SCALE_MODES[(index + 1) % SCALE_MODES.length]!
    this.say(`Scale ${this.song.scale}`)
  }

  /**
  Change the key. With the song's notes following the key, everything
  recorded on bass, chords and lead moves to the same scale degrees in the
  new one; drums stay as they are. Backspace on the Song screen takes the
  change back.
  */
  setKey(key: Key): void {
    this.releaseAll()
    const before = this.song.key
    const moved: KeyChange['moved'] = []
    if (this.song.followKey) {
      for (const [index, track] of this.song.tracks.entries()) {
        if (track.sound.kind === 'drums') {
          continue
        }

        const notes = this.looper.mapNotes(index, (each) =>
          each.map((note) => moveToKey(note, before, key))
        )
        if (notes.length > 0) {
          moved.push({ track: index, notes })
        }
      }
    }

    this.song.key = key
    this.previousChord = undefined
    this.keyChanges.add({ key: before, moved, followed: this.song.followKey })
    this.tellKey()
    if (moved.length > 0) {
      this.say(`Moved the notes to ${keyName(key)}; Backspace takes it back`)
    } else {
      this.changed()
    }
  }

  /**
  Go to the key the whole jam changed to, notes and all.
  */
  followPlayKey(): void {
    if (playKey.scale === undefined) {
      this.changed()
      return
    }

    const key = keyOfScale(playKey.scale)
    if (keyName(key) === keyName(this.song.key)) {
      this.changed()
    } else {
      this.setKey(key)
    }
  }

  /**
  In a jam that is in a key, changing it here changes it for everyone.
  */
  private tellKey(): void {
    const { scale } = playKey
    const name = keyName(this.song.key)
    if (scale !== undefined && keyName(keyOfScale(scale)) !== name) {
      this.shareKey(name)
    }
  }

  /**
  Take back the last key change: the key, and the notes it moved.
  */
  undoKey(): void {
    const change = this.keyChanges.takeBack()
    if (!change) {
      this.say('No key change to take back')
      return
    }

    this.releaseAll()
    // Notes recorded since the change go back by scale degree, as the
    // change moved the others; those it moved get their own notes back.
    let overdubs = false
    if (change.followed) {
      const now = this.song.key
      for (const [index, track] of this.song.tracks.entries()) {
        if (track.sound.kind === 'drums') {
          continue
        }

        const back = this.looper.mapNotes(index, (each) =>
          each.map((note) => moveToKey(note, now, change.key))
        )
        overdubs ||= back.length > 0
      }
    }

    for (const { track, notes } of change.moved) {
      this.looper.restoreNotes(track, notes)
    }

    this.song.key = change.key
    this.previousChord = undefined
    this.tellKey()
    this.say(
      `Back to ${keyName(change.key)}${overdubs || change.moved.length > 0 ? ', notes and all' : ''}`
    )
  }

  /**
  Whether recorded notes move with the key.
  */
  toggleFollowKey(): void {
    this.song.followKey = !this.song.followKey
    this.say(
      this.song.followKey
        ? 'Notes move with the key'
        : 'Notes stay as played when the key changes'
    )
  }

  // Looper

  record(): void {
    this.looper.recordTrack = this.track
    this.looper.record(this.heard())
  }

  /**
  What a MIDI controller's button does. They do what the keys do, but Play
  only plays and Stop only stops.
  */
  pressButton(button: Exclude<JamButton, 'previousTrack' | 'nextTrack'>): void {
    const { looper } = this
    switch (button) {
      case 'play': {
        if (!looper.running) {
          this.playStop()
        }

        break
      }

      case 'stop': {
        this.stop()
        break
      }

      case 'restart': {
        this.stop()
        this.playStop()
        break
      }

      case 'record': {
        // The first take ends here. The key goes on overdubbing, but someone
        // at the controller may be about to play over the loop.
        if (looper.state === 'first') {
          looper.recordTrack = this.track
          looper.closeTake(this.heard())
          this.say('Loop closed: Record adds to it')
        } else {
          this.record()
        }

        break
      }

      case 'loop': {
        looper.recordTrack = this.track
        if (!looper.closeTake(this.heard())) {
          this.say(
            looper.state === 'armed'
              ? 'Play a note to start recording'
              : 'No loop yet: Record starts one'
          )
        }

        break
      }

      case 'capture': {
        this.capture()
        break
      }

      case 'click': {
        this.toggleMetronome()
        break
      }

      case 'quantize': {
        this.pressQuantize()
        break
      }

      case 'undo': {
        this.pressUndo()
        break
      }

      case 'mute': {
        this.toggleMuteAll()
        break
      }

      case 'previous': {
        this.stepSound(-1)
        break
      }

      case 'next': {
        this.stepSound(1)
        break
      }
    }
  }

  /**
  Make what was just played over the loop part of it, though nothing was
  recording.
  */
  capture(): void {
    const { looper } = this
    if (looper.recordingNow) {
      this.say("It's recording already, so what you play is kept")
      return
    }

    if (looper.state !== 'playing') {
      this.say(
        looper.hasLoop
          ? 'Play the loop and play over it, then capture that'
          : 'No loop yet: Record starts one'
      )
      return
    }

    const count = looper.capture()
    this.say(
      count === 0
        ? 'Nothing to capture yet: play over the loop first'
        : `Captured ${count} ${count === 1 ? 'note' : 'notes'} as a new layer`
    )
  }

  /**
  Stop the loop, if it plays.
  */
  stop(): void {
    if (this.looper.running) {
      this.playStop()
    }
  }

  /**
  Silence the whole band, or bring it back, whatever each track's own mute.
  */
  toggleMuteAll(): void {
    const { engine } = this
    engine.muted = !engine.muted
    this.say(engine.muted ? 'Muted the band' : 'The band is back')
  }

  /**
  In a jam, `app` is the one the MIDI controller plays now.
  */
  setPlaying(app: string, active: boolean): void {
    this.playingOn = active ? undefined : app
    this.changed()
  }

  playStop(): void {
    const heard = this.heard()
    if (this.looper.running) {
      this.releaseAll()
      this.looper.stop(heard)
    } else {
      this.releaseLetters()
      this.looper.play()
    }
  }

  /**
  A recorded note or chord by its notes, or a drum hit by its pad.
  */
  private eventName({ notes, pad }: RecordedEvent): string {
    return pad === undefined
      ? (notes ?? []).map((note) => noteName(note)).join(' ')
      : (PADS.find((each) => each.id === pad)?.name ?? pad)
  }

  /**
  Backspace: take back the last note recorded on this track.
  */
  undo(): void {
    this.uncleared = undefined
    // Ctrl+Y now brings back what Backspace takes back, not a sound.
    this.replaced[this.track] = undefined
    if (this.unclear()) {
      return
    }

    const taken = this.looper.undoNote(this.track)
    switch (taken.result) {
      case 'note': {
        this.say(`Took back ${this.eventName(taken.event)}`)
        break
      }

      case 'layer': {
        this.say('Took back the last layer')
        break
      }

      case 'unsnapped': {
        this.say(`Put ${notesText(taken.moved)} back where you played them`)
        break
      }

      case 'unedited': {
        this.say(uneditedText(taken.edit))
        break
      }

      case 'used-up': {
        this.say(
          `Backspace takes back the last ${this.looper.undoNotes} notes; Delete takes back a whole layer`
        )
        break
      }

      case 'nothing': {
        this.say('Nothing to undo on this track')
        break
      }
    }
  }

  /**
  Ctrl+Y: bring back the note or layer taken back last on this track.
  Returns where a layer brought back is in the track's layers.
  */
  bringBack(): number | undefined {
    this.cleared = undefined
    if (this.reclear() || this.bringBackEdited()) {
      return undefined
    }

    const back = this.looper.bringBack(this.track)
    switch (back.result) {
      case 'note': {
        this.say(`Brought back ${this.eventName(back.event)}`)
        return undefined
      }

      case 'layer': {
        this.say('Brought back a layer')
        return back.index
      }

      case 'snapped': {
        this.say(`Snapped ${notesText(back.moved)} again`)
        return undefined
      }

      case 'edited': {
        this.say(
          `Changed ${notesText(back.edit.events.length)} again, as on the piano roll`
        )
        return undefined
      }

      case 'nothing': {
        this.say('Nothing to bring back on this track')
        return undefined
      }
    }
  }

  /**
  Shift+8 (*) snaps this track's notes in the scene playing to the grid.
  Backspace puts them back.
  */
  snapTrack(): void {
    this.uncleared = undefined
    const snapped = this.looper.snapTrack(this.track)
    switch (snapped.result) {
      case 'snapped': {
        const undo =
          this.looper.undoNotes > 0 ? '; Backspace puts them back' : ''
        this.say(
          `Snapped ${notesText(snapped.moved)} to ${snapped.quantize}${undo}`
        )
        break
      }

      case 'on-grid': {
        this.say(
          `Every note on this track is on the ${this.song.quantize} grid already`
        )
        break
      }

      case 'grid-off': {
        this.say('Pick a grid with 8 first, then * snaps the track to it')
        break
      }

      case 'nothing': {
        this.say('Nothing to snap on this track yet')
        break
      }
    }
  }

  /**
  Quantise on a controller: it snaps this track's notes, to 1/16 with the grid
  off. Before there are any it moves on to the next grid, as 8 does.
  */
  private pressQuantize(): void {
    const grid = this.song.quantize === 'off' ? SNAP_GRID : this.song.quantize
    this.uncleared = undefined
    const snapped = this.looper.snapTrack(this.track, grid)
    switch (snapped.result) {
      case 'snapped': {
        const undo = this.looper.undoNotes > 0 ? '; Undo puts them back' : ''
        this.say(`Snapped ${notesText(snapped.moved)} to ${grid}${undo}`)
        break
      }

      case 'on-grid': {
        this.say(
          `Every note on this track is on the ${grid} grid already: hold Quantise for the next grid`
        )
        break
      }

      case 'grid-off':
      case 'nothing': {
        this.cycleQuantize()
        break
      }
    }
  }

  /**
  Undo on a controller: a snap goes back by itself, before the layer does.
  */
  private pressUndo(): void {
    if (this.editor.active) {
      this.editKey({ char: 'u' })
      return
    }

    this.uncleared = undefined
    const edit = this.looper.undoEdit(this.track)
    if (edit === undefined) {
      this.undoLayer()
      return
    }

    const { length } = edit.events
    this.say(
      edit.kind === 'snapped'
        ? `Put ${notesText(length)} back where you played ${length === 1 ? 'it' : 'them'}`
        : uneditedText(edit)
    )
  }

  /**
  Delete or Shift+Backspace: take back the newest layer on this track.
  */
  undoLayer(): void {
    this.uncleared = undefined
    if (this.unclear()) {
      return
    }

    this.say(
      this.looper.undoLayer(this.track)
        ? 'Took back the last layer'
        : 'Nothing to undo on this track'
    )
  }

  /**
  Mute a layer of this track, or turn it back on, counted from the oldest.
  Leave `muted` out to flip it.
  */
  muteLayer(index: number, muted?: boolean): void {
    const { layers } = this.trackState
    const layer = layers[index]
    if (!layer) {
      this.say('Nothing recorded on this track yet')
      return
    }

    const mute = muted ?? !layer.muted
    const which = `layer ${index + 1} of ${layers.length}`
    if (mute === Boolean(layer.muted)) {
      this.say(
        `${which[0]!.toUpperCase()}${which.slice(1)} is already ${mute ? 'muted' : 'on'}`
      )
      return
    }

    this.looper.setLayerMuted(this.track, index, mute)
    this.say(`${mute ? 'Muted' : 'Unmuted'} ${which}`)
  }

  /**
  Delete one layer of this track, counted from the oldest, wherever it is.
  */
  deleteLayer(index: number): void {
    const { length } = this.trackState.layers
    if (!this.looper.deleteLayer(this.track, index)) {
      this.say('Nothing recorded on this track yet')
      return
    }

    this.say(`Deleted layer ${index + 1} of ${length}; Ctrl+Y brings it back`)
  }

  // Scenes

  /**
  Play another scene, counted from 0: on the next bar while the loop
  plays, or right away.
  */
  goToScene(index: number): void {
    this.releaseLetters()
    const result = this.looper.goToScene(index)
    const name = `Scene ${index + 1}`
    switch (result) {
      case 'now': {
        this.say(
          this.looper.hasLoop
            ? name
            : `${name} has no loop yet; Enter records one`
        )
        break
      }

      case 'next-bar': {
        // Lasting, and counting down on the line, until the scene starts.
        this.sceneWaitText = `${name} starts on the next bar`
        this.say(this.sceneWaitText, { stay: true })
        break
      }

      case 'stay': {
        this.say(`Staying on scene ${this.song.scene + 1}`)
        break
      }

      case 'recording': {
        this.say('Close the loop first, then pick a scene')
        break
      }

      case 'missing': {
        this.say(`There's no scene ${index + 1}`)
        break
      }
    }
  }

  /**
  The message that says a scene waits for the next bar.
  */
  private sceneWaitText: string | undefined

  /**
  The message to show, in `room` characters: a scene waiting for the next
  bar counts down the beats to it, "Scene 2 starts on the next bar, in 3
  beats", the way play waiting for the other apps' bar does.
  */
  messageAt(room = Infinity, heard = this.heard()): string | undefined {
    const { message } = this
    const { nextScene } = this.looper
    const startsAt = this.looper.sceneStartsAt()
    if (
      nextScene === undefined ||
      startsAt === undefined ||
      message === undefined ||
      message !== this.sceneWaitText
    ) {
      return message
    }

    const name = `Scene ${nextScene + 1}`
    const wait = barWait({
      startsAt: startsAt / this.sampleRate,
      now: heard / this.sampleRate,
      tempo: this.song.tempo,
      room: room - name.length - 1,
    })
    return wait === undefined ? message : `${name} ${wait}`
  }

  /**
  The scene after the one that's next (or playing), for a key that steps
  through them.
  */
  stepScene(direction: 1 | -1 = 1): void {
    const count = this.song.scenes.length
    if (count < 2) {
      this.say("This song has one scene; add one on the Scenes screen (')")
      return
    }

    const from = this.looper.nextScene ?? this.song.scene
    this.goToScene((from + direction + count) % count)
  }

  /**
  Add a scene after the others: an empty one as long as the scene playing,
  or a copy of it. Returns its index, or undefined when the song is full.
  */
  addScene(copy: boolean): number | undefined {
    const { song } = this
    if (song.scenes.length >= MAX_SCENES) {
      this.say(`A song holds up to ${MAX_SCENES} scenes`)
      return undefined
    }

    storeScene(song)
    const playing = sceneAt(song, song.scene)!
    const scene = copy
      ? copyScene(playing)
      : {
          loopTicks: playing.loopTicks,
          layers: song.tracks.map(() => []),
        }
    const index = song.scenes.length
    song.scenes.push(scene)
    this.sceneEdits.add({ kind: 'add', index, made: sceneText(scene) })
    this.say(
      copy
        ? `Copied scene ${song.scene + 1} to scene ${index + 1}`
        : `Added scene ${index + 1}`
    )
    return index
  }

  /**
  Delete a scene, counted from 0. The scene playing can only go while the
  loop is stopped; the one before it (or after) takes its place.
  */
  deleteScene(index: number): boolean {
    const { song } = this
    if (index < 0 || index >= song.scenes.length) {
      return false
    }

    if (song.scenes.length === 1) {
      this.say('A song keeps at least one scene')
      return false
    }

    const scene = this.removeScene(index)
    if (scene === undefined) {
      return false
    }

    this.sceneEdits.add({ kind: 'delete', index, scene })
    this.say(`Deleted scene ${index + 1}; Backspace brings it back`)
    return true
  }

  /**
  Take a scene out of the song, and return it, unless it's playing.
  */
  private removeScene(index: number): Scene | undefined {
    const { song, looper } = this
    if (index === song.scene) {
      if (looper.running) {
        this.say(
          `Scene ${index + 1} is playing; stop, or go to another scene, first`
        )
        return undefined
      }

      looper.goToScene(index > 0 ? index - 1 : index + 1)
    }

    storeScene(song)
    const [scene] = song.scenes.splice(index, 1)
    if (song.scene > index) {
      song.scene--
    }

    if (looper.nextScene !== undefined) {
      looper.nextScene =
        looper.nextScene === index
          ? undefined
          : looper.nextScene - (looper.nextScene > index ? 1 : 0)
    }

    this.changed()
    return scene
  }

  /**
  Take back the last scene added, copied or deleted.
  */
  undoScene(): void {
    const edit = this.sceneEdits.takeBack()
    if (!edit) {
      this.say('No scene change to take back')
      return
    }

    const { song, looper } = this
    if (edit.kind === 'delete') {
      song.scenes.splice(edit.index, 0, edit.scene)
      if (song.scene >= edit.index) {
        song.scene++
      }

      if (looper.nextScene !== undefined && looper.nextScene >= edit.index) {
        looper.nextScene++
      }

      this.say(`Scene ${edit.index + 1} is back`)
      return
    }

    const scene = sceneAt(song, edit.index)
    if (scene === undefined || sceneText(scene) !== edit.made) {
      this.say(
        `Scene ${edit.index + 1} has changed since it was added; delete it to take it away`
      )
      return
    }

    if (this.removeScene(edit.index) === undefined) {
      // Kept for when it can go.
      this.sceneEdits.add(edit)
      return
    }

    this.say(`Took back scene ${edit.index + 1}`)
  }

  /**
  \ (twice): clear the selected track in the scene playing. Backspace takes
  the clear back while nothing new is recorded on the track.
  */
  clearTrack(): void {
    const { track } = this
    const { layers } = this.trackState
    const steps = this.looper.clearTrack(track)
    this.cleared =
      layers.length === 0
        ? undefined
        : { kind: 'track', scene: this.song.scene, track, layers, steps }
    this.say(
      `Cleared ${this.trackLabel(track).toLowerCase()}${layers.length === 0 ? '' : '; Backspace takes it back'}`
    )
  }

  /**
  | (twice): clear every track in the scene playing, and the loop length.
  Backspace takes the clear back while nothing new is recorded.
  */
  clearAll(): void {
    const layers = this.song.tracks.map((track) => track.layers)
    const { loopTicks } = this.song
    const steps = this.looper.clearAll()
    const what =
      this.song.scenes.length > 1 ? `scene ${this.song.scene + 1}` : 'the loop'
    this.cleared =
      loopTicks === 0
        ? undefined
        : { kind: 'all', scene: this.song.scene, layers, loopTicks, steps }
    this.say(
      `Cleared ${what}${loopTicks === 0 ? '' : '; Backspace takes it back'}`
    )
  }

  /**
  The clear Backspace can take back, or Ctrl+Y bring back again, while it
  still stands: nothing recorded since, in the same scene.
  */
  private clearToTakeBack(): Cleared | undefined {
    const { cleared } = this
    if (cleared?.scene !== this.song.scene) {
      return undefined
    }

    const untouched =
      cleared.kind === 'track'
        ? this.song.tracks[cleared.track]?.layers.length === 0
        : this.song.loopTicks === 0 &&
          this.song.tracks.every((track) => track.layers.length === 0)
    return untouched ? cleared : undefined
  }

  /**
  Backspace or Delete right after a clear: put back what it cleared.
  Returns false when there is no clear to take back.
  */
  private unclear(): boolean {
    const cleared = this.clearToTakeBack()
    this.cleared = undefined
    if (cleared === undefined) {
      return false
    }

    if (cleared.kind === 'track') {
      this.looper.setLayers(cleared.track, cleared.layers, cleared.steps)
      this.say(
        `${this.trackLabel(cleared.track)} is back; Ctrl+Y clears it again`
      )
    } else {
      this.song.loopTicks = cleared.loopTicks
      for (const [index, layers] of cleared.layers.entries()) {
        this.looper.setLayers(index, layers, cleared.steps)
      }

      this.say(
        `${this.song.scenes.length > 1 ? `Scene ${this.song.scene + 1}` : 'The loop'} is back; Ctrl+Y clears it again`
      )
    }

    this.uncleared = cleared
    return true
  }

  /**
  Ctrl+Y right after a clear was taken back: clear again.
  */
  private reclear(): boolean {
    const { uncleared } = this
    this.uncleared = undefined
    if (uncleared?.scene !== this.song.scene) {
      return false
    }

    if (uncleared.kind === 'track') {
      if (this.song.tracks[uncleared.track]?.layers !== uncleared.layers) {
        return false
      }

      const { track } = this
      this.track = uncleared.track
      this.clearTrack()
      this.track = track
    } else {
      if (this.song.loopTicks !== uncleared.loopTicks) {
        return false
      }

      this.clearAll()
    }

    return true
  }

  /**
  Whether each track's sound is edited, as of its last change.
  */
  private readonly edits: boolean[] = []
  /**
  The edited sound , or . left on each track, and the sound that took its
  place, for Ctrl+Y.
  */
  private readonly replaced: Array<
    { edited: Sound; by: Sound; origin: Sound } | undefined
  > = []

  /**
  The kit or set each track's sound was picked as, to tell an edited sound.
  */
  private readonly origins: Array<Sound | undefined> = []

  private cleared: Cleared | undefined
  private uncleared: Cleared | undefined

  // Files

  /**
  Where saving writes: the file the song came from, or the songs folder.
  */
  songPath(): string {
    return this.file ?? songFile(this.song.name)
  }

  save(file = this.songPath()): string {
    saveSong(this.song, file)
    this.say(`Saved ${path.basename(file)}`)
    return file
  }

  /**
  Give the song a new name. A song in the songs folder moves to the file
  for its new name, so saving as you go follows it; a song opened from a
  file elsewhere keeps its file. It never writes over another song: when a
  song is already saved under the new name, nothing changes and it says
  so. Returns whether the song now has that name.
  */
  rename(name: string): boolean {
    const next = name.trim().replaceAll(/\s+/gv, ' ')
    if (next === '') {
      this.say('A song needs a name', { stay: true })
      return false
    }

    const old = this.song.name
    if (next === old) {
      this.say(`It's already called ${next}`)
      return true
    }

    const from = this.songPath()
    const inFolder =
      this.file === undefined ||
      path.resolve(path.dirname(this.file)) === path.resolve(songsDirectory())
    const to = inFolder ? songFile(next) : from
    const moving = path.resolve(to) !== path.resolve(from)
    if (moving && fs.existsSync(to)) {
      this.say(
        `There's already a song saved as ${path.basename(to)}; pick another name`,
        { stay: true }
      )
      return false
    }

    const onDisk = fs.existsSync(from)
    this.song.name = next
    if (onDisk || hasNotes(this.song)) {
      try {
        if (moving) {
          fs.mkdirSync(path.dirname(to), { recursive: true })
          // `wx` fails rather than write over a file that turned up meanwhile.
          fs.writeFileSync(to, serializeSong(this.song), { flag: 'wx' })
        } else {
          // Same file: write it whole or not at all, as every save does.
          saveSong(this.song, to)
        }
      } catch (error) {
        this.song.name = old
        this.say(`Couldn't rename: ${(error as Error).message}`, {
          stay: true,
        })
        return false
      }

      if (moving && onDisk) {
        fs.rmSync(from, { force: true })
      }
    }

    if (this.file !== undefined) {
      this.file = to
    }

    this.say(
      moving && onDisk
        ? `Renamed ${old} to ${next} (${path.basename(to)})`
        : `Renamed ${old} to ${next}`
    )
    return true
  }

  /**
  Open another saved song. Opening replaces this one, so it saves first when
  anything is recorded, a take still being recorded included. Returns false
  when `file` is this song's own file.
  */
  open(file: string): boolean {
    if (path.resolve(file) === path.resolve(this.songPath())) {
      this.say(`${this.song.name} is the song that's open`)
      return false
    }

    // Stopping keeps a take in progress in the song, so it's saved too.
    const heard = this.heard()
    this.releaseAll()
    this.looper.stop(heard)
    const saved = hasNotes(this.song) ? this.save() : undefined
    this.load(file)
    if (saved !== undefined) {
      this.say(`Saved ${path.basename(saved)} and opened ${this.song.name}`)
    }

    return true
  }

  /**
  Load a saved song in place of this one. The engine keeps running, so the
  sound output carries on.
  */
  load(file: string): void {
    this.cleared = undefined
    this.uncleared = undefined
    const song = loadSong(file, { quantize: this.defaultQuantize })
    this.file = file
    this.looper.stop()
    this.releaseAll()
    // Key changes and scene edits belong to the song they were made in.
    this.keyChanges.clear()
    this.sceneEdits.clear()
    const missing = loadSongSampleKits(song.tracks.map((track) => track.sound))
    const sets = loadSongSets(song.tracks, this.sampleRate)
    Object.assign(this.song, song)
    this.engine.tempo = song.tempo
    this.onTempo?.(song.tempo)
    this.track = 0
    this.looper.recordTrack = 0
    this.previousChord = undefined
    for (let index = 0; index < this.song.tracks.length; index++) {
      this.origins[index] = this.savedSound(index)
      this.replaced[index] = undefined
      this.syncTrack(index)
    }

    this.warmSets()
    for (const watcher of this.loadWatchers) {
      watcher()
    }

    this.say(
      [
        `Loaded ${song.name}`,
        ...missing
          .slice(0, 1)
          .map((folder) => `can't find its drum samples in ${folder}`),
        ...sets,
      ].join('; ')
    )
  }

  /**
  Write the loop as a MIDI file. A file already there is kept: the new one
  gets a number on the end instead.
  */
  exportMidi(file: string, passes = 1): string {
    return exportMidi(this, file, passes)
  }

  /**
  The 9 key: write the scene playing as a MIDI file and a WAV, side by
  side, named `base` with .mid and .wav. A name already taken gets a
  number on the end, for both.
  */
  async exportScene(base: string): Promise<void> {
    return exportScene(this, base)
  }

  /**
  True while a WAV bounce is rendering.
  */
  bouncing = false

  /**
  Render the loop to a WAV file a slice at a time, so the band keeps playing
  and the screen keeps moving while it works.
  */
  async bounceWav(file: string, passes = 2): Promise<string | undefined> {
    return bounceWav(this, file, passes)
  }

  /**
  A clean slate: same sounds, nothing recorded.
  */
  resetTrack(index: number, sound: Sound): void {
    this.song.tracks[index] = newTrack(sound)
    this.origins[index] = cloneSound(sound)
    this.syncTrack(index)
  }
}
