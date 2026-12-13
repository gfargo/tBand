import fs from 'node:fs'
import path from 'node:path'
import { writeNewFile } from '@gfargo/tsoundkit/midi'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import { DEFAULT_UNDO_STEPS, UndoHistory } from '@gfargo/tsoundkit/undo'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import type { AudioOutput } from '../audio/output.js'
import { PADS, type PadId } from '../drums/pads.js'
import { Engine } from '../engine/engine.js'
import { cloneSound, TRACK_KINDS, type Sound } from '../engine/patch.js'
import {
  keyName,
  moveToKey,
  noteName,
  SCALE_MODES,
  type Key,
} from '../music/theory.js'
import { drumSounds } from '../sounds/drums.js'
import { saveUserKit, soundsFor } from '../sounds/user-kits.js'
import { bounceSongInSlices, songToMidi } from '../song/export.js'
import { Looper, type HeldRecording, type MovedNotes } from '../song/looper.js'
import {
  MAX_TEMPO,
  MIN_TEMPO,
  QUANTIZE_STEPS,
  hasNotes,
  loadSong,
  newSong,
  newTrack,
  saveSong,
  serializeSong,
  songFile,
  songsDirectory,
  type Song,
} from '../song/song.js'
import { playForKey, type Played } from './layout.js'

type HeldKey = {
  track: number
  played: Played
  recording: HeldRecording | undefined
  // The frame each note starts on; a strum spreads them out.
  onFrames: number[]
}

/**
A key change, kept so it can be taken back: the key before, and the notes
it moved on each track.
*/
type KeyChange = {
  key: Key
  moved: Array<{ track: number; notes: MovedNotes[] }>
}

export const DEFAULT_VELOCITY = 0.8
/**
How long an ordinary message stays on screen, in milliseconds.
*/
export const MESSAGE_TIME = 4000
export const ACCENT_VELOCITY = 1

/**
The instrument as the screen sees it: four tracks, the looper and every
action a key can take. The screen only draws; this does the work.
*/
export class Band {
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
  message: string | undefined
  /**
  How long an ordinary message stays, in milliseconds (0: until the next).
  */
  messageTime: number
  output: AudioOutput | undefined
  onChange?: () => void
  /**
  Called when the tempo changes here (a key, a tap, a song opened), not when
  another app changed it: with `--sync`, it goes to the other apps.
  */
  onTempo?: (tempo: number) => void
  private readonly held = new Map<string, HeldKey>()
  private readonly watchers = new Set<() => void>()
  private previousChord: number[] | undefined
  private readonly tapTempo = new TapTempo({ min: MIN_TEMPO, max: MAX_TEMPO })
  private messageTimer: ReturnType<typeof setTimeout> | undefined
  private readonly keyChanges = new UndoHistory<KeyChange>(DEFAULT_UNDO_STEPS)

  constructor(
    readonly sampleRate: number,
    song: Song = newSong(),
    {
      undoNotes,
      messageTime = MESSAGE_TIME,
    }: {
      /**
      How many recorded notes Backspace can take back (`--undo`).
      */
      undoNotes?: number
      /**
      How long an ordinary message stays, in milliseconds.
      */
      messageTime?: number
    } = {}
  ) {
    this.song = song
    this.messageTime = messageTime
    this.engine = new Engine(
      song.tracks.map((track) => track.sound),
      sampleRate,
      drumSounds,
      song.tempo
    )
    this.looper = new Looper(song, this.engine, sampleRate, undoNotes)
    this.looper.onChange = () => {
      this.changed()
    }

    for (let index = 0; index < song.tracks.length; index++) {
      this.syncTrack(index)
    }
  }

  /**
  The engine frame the player hears now (or the next frame, with no output).
  */
  heard(): number {
    return this.output?.heardFrame() ?? this.engine.frame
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
  Show a message under the panel. It clears itself after `messageTime`,
  unless a newer one took its place; with `stay`, it stays until the next
  one, for news that holds until something changes (no sound, a bounce
  under way, a clear waiting for its second press).
  */
  say(message: string | undefined, { stay = false } = {}): void {
    clearTimeout(this.messageTimer)
    this.messageTimer = undefined
    this.message = message
    if (message !== undefined && !stay && this.messageTime > 0) {
      this.messageTimer = setTimeout(() => {
        this.messageTimer = undefined
        if (this.message !== message) {
          return
        }

        this.message = undefined
        this.changed()
      }, this.messageTime)
      // A message waiting to clear never keeps tBand from quitting.
      this.messageTimer.unref()
    }

    this.changed()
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

    const { track } = this
    const heard = this.heard()
    const start = this.liveFrame()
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
        undefined,
        played.pad,
        velocity,
        heard
      )
    } else {
      if (state.sound.kind === 'chords') {
        this.previousChord = played.notes
        // A new chord replaces the one still ringing from another key.
        for (const [other, held] of this.held) {
          if (held.track === track && held.played.kind === 'notes') {
            this.keyUp(other)
          }
        }
      }

      const strum = Math.round((state.sound.strum ?? 0) * this.sampleRate)
      const onFrames: number[] = []
      for (const [index, note] of played.notes.entries()) {
        const frame = start + index * strum
        onFrames.push(frame)
        this.engine.schedule(frame, {
          type: 'noteOn',
          track,
          note,
          velocity,
        })
      }

      recording = this.looper.noteStart(
        track,
        played.notes,
        undefined,
        velocity,
        heard
      )
      this.held.set(lower, { track, played, recording, onFrames })
    }

    this.lastPlayed[track] = played.label
    this.changed()
    return true
  }

  keyUp(key: string): void {
    const lower = key.toLowerCase()
    const held = this.held.get(lower)
    if (!held) {
      return
    }

    this.held.delete(lower)
    if (held.played.kind === 'notes') {
      // A note still waiting for its strum is let go right after it starts,
      // not before, or it would ring until something stops every note.
      const end = this.liveFrame()
      for (const [index, note] of held.played.notes.entries()) {
        this.engine.schedule(Math.max(held.onFrames[index] ?? end, end), {
          type: 'noteOff',
          track: held.track,
          note,
        })
      }
    }

    this.looper.noteEnd(held.recording, this.heard())
  }

  releaseAll(): void {
    // A Map's iterator copes with keys deleted along the way.
    for (const key of this.held.keys()) {
      this.keyUp(key)
    }
  }

  /**
  Keys held now, for lighting them up.
  */
  heldKeys(): Iterable<string> {
    return this.held.keys()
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

    const played = playForKey(kind, 'z', {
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
        })
        this.engine.schedule(
          this.engine.frame + Math.round(this.sampleRate * 0.4),
          { type: 'noteOff', track: this.track, note }
        )
      }
    }
  }

  // Tracks

  selectTrack(index: number): void {
    if (index < 0 || index >= this.song.tracks.length || index === this.track) {
      return
    }

    this.releaseAll()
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
  savedSound(): Sound | undefined {
    const { name } = this.trackState.sound
    // A saved kit of the same name is the newer one.
    return this.sounds().findLast((sound) => sound.name === name)
  }

  stepSound(direction: 1 | -1): void {
    const list = this.sounds()
    const current = list.findIndex(
      (sound) => sound.name === this.trackState.sound.name
    )
    const next = list[(current + direction + list.length) % list.length]!
    this.setSound(next)
  }

  setSound(sound: Sound): void {
    this.releaseAll()
    this.trackState.sound = cloneSound(sound)
    this.syncTrack(this.track)
    this.say(`${this.trackLabel(this.track)}: ${sound.name}`)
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

    this.releaseAll()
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

  toggleMetronome(): void {
    this.song.metronome = !this.song.metronome
    this.say(`Metronome ${this.song.metronome ? 'on' : 'off'}`)
  }

  cycleQuantize(): void {
    const index = QUANTIZE_STEPS.indexOf(this.song.quantize)
    this.song.quantize = QUANTIZE_STEPS[(index + 1) % QUANTIZE_STEPS.length]!
    this.say(`Quantize ${this.song.quantize}`)
  }

  cycleScale(): void {
    this.releaseAll()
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
    this.keyChanges.add({ key: before, moved })
    if (moved.length > 0) {
      this.say(`Moved the notes to ${keyName(key)}; Backspace takes it back`)
    } else {
      this.changed()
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
    for (const { track, notes } of change.moved) {
      this.looper.restoreNotes(track, notes)
    }

    this.song.key = change.key
    this.previousChord = undefined
    this.say(
      `Back to ${keyName(change.key)}${change.moved.length > 0 ? ', notes and all' : ''}`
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

  playStop(): void {
    const heard = this.heard()
    this.releaseAll()
    if (this.looper.running) {
      this.looper.stop(heard)
    } else {
      this.looper.play()
    }
  }

  /**
  Backspace: take back the last note recorded on this track.
  */
  undo(): void {
    const taken = this.looper.undoNote(this.track)
    switch (taken.result) {
      case 'note': {
        const { notes, pad } = taken.event
        const what =
          pad === undefined
            ? (notes ?? []).map((note) => noteName(note)).join(' ')
            : (PADS.find((each) => each.id === pad)?.name ?? pad)
        this.say(`Took back ${what}`)
        break
      }

      case 'layer': {
        this.say('Took back the last layer')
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
  Delete or Shift+Backspace: take back the newest layer on this track.
  */
  undoLayer(): void {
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

    const left = length - 1
    this.say(
      `Deleted layer ${index + 1} of ${length}; ${left > 0 ? left : 'none'} left`
    )
  }

  clearTrack(): void {
    this.looper.clearTrack(this.track)
    this.say(`Cleared ${this.trackLabel(this.track).toLowerCase()}`)
  }

  clearAll(): void {
    this.looper.clearAll()
    this.say('Cleared the loop')
  }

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
        fs.mkdirSync(path.dirname(to), { recursive: true })
        // `wx` fails rather than write over a file that turned up meanwhile.
        fs.writeFileSync(to, serializeSong(this.song), {
          flag: moving ? 'wx' : 'w',
        })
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
  anything is recorded. Returns false when `file` is this song's own file.
  */
  open(file: string): boolean {
    if (path.resolve(file) === path.resolve(this.songPath())) {
      this.say(`${this.song.name} is the song that's open`)
      return false
    }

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
    const song = loadSong(file)
    this.file = file
    this.looper.stop()
    this.releaseAll()
    // Key changes belong to the song they were made in.
    this.keyChanges.clear()
    Object.assign(this.song, song)
    this.engine.tempo = song.tempo
    this.onTempo?.(song.tempo)
    this.track = 0
    this.looper.recordTrack = 0
    this.previousChord = undefined
    for (let index = 0; index < this.song.tracks.length; index++) {
      this.syncTrack(index)
    }

    this.say(`Loaded ${song.name}`)
  }

  /**
  Write the loop as a MIDI file. A file already there is kept: the new one
  gets a number on the end instead.
  */
  exportMidi(file: string, passes = 1): string {
    const directory = path.dirname(file)
    fs.mkdirSync(directory, { recursive: true })
    const written = writeNewFile(
      directory,
      path.basename(file, '.mid'),
      '.mid',
      songToMidi(this.song, passes)
    )
    this.say(`Wrote ${path.basename(written)}`)
    return written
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
    if (this.bouncing) {
      this.say('Already bouncing')
      return undefined
    }

    this.bouncing = true
    let shown = -1
    try {
      const audio = await bounceSongInSlices(this.song, this.sampleRate, {
        passes,
        onProgress: (fraction) => {
          const percent = Math.floor(fraction * 10) * 10
          if (percent === shown) {
            return
          }

          shown = percent
          this.say(`Bouncing ${path.basename(file)}… ${percent}%`, {
            stay: true,
          })
        },
      })
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, encodeWav(audio, this.sampleRate, 2))
      this.say(`Wrote ${path.basename(file)}`)
      return file
    } catch (error) {
      this.say(`Couldn't bounce: ${(error as Error).message}`)
      return undefined
    } finally {
      this.bouncing = false
    }
  }

  /**
  A clean slate: same sounds, nothing recorded.
  */
  resetTrack(index: number, sound: Sound): void {
    this.song.tracks[index] = newTrack(sound)
    this.syncTrack(index)
  }
}
