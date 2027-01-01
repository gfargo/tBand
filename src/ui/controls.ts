import path from 'node:path'
import type { Key } from 'ink'
import { KeyTracker, type InputMode } from '@gfargo/tsoundkit/key-tracker'
import {
  normalizeKey,
  reportsKeyText,
  splitKeys,
  type KeyPress,
} from '@gfargo/tsoundkit/keys'
import { ConfirmTwice } from '@gfargo/tsoundkit/confirm'
import type { JamButton } from '@gfargo/tsoundkit/jam'
import type { MidiInputEvent } from '@gfargo/tsoundkit/midi-input'
import { isTooSmall, tooSmallAllows } from '@gfargo/tsoundkit/too-small'
import { SetPicker, type SetPickerState } from '@gfargo/tsoundkit/sample-sets'
import { slicesDirectory } from '@gfargo/tsoundkit/slices'
import { helpOwnsKey, helpPageStep, turnHelpPage } from '@gfargo/tsoundkit/ink'
import { ACCENT_VELOCITY, DEFAULT_VELOCITY, type Band } from '../band/band.js'
import { padForKey, slotForKey } from '../band/layout.js'
import { midiAction } from '../band/midi.js'
import type { PadId } from '../drums/pads.js'
import { SAMPLE_MODES, type SampleMode } from '../engine/patch.js'
import { setSound } from '../sounds/sets.js'
import {
  filterSongs,
  savedSongs,
  type SongEntry,
  type SongMatch,
} from '../song/browser.js'
import { MAX_SCENES } from '../song/song.js'
import { parameterName, parametersFor, sectionStep } from './parameters.js'
import {
  nextRollSetting,
  type RollPlacement,
  type RollSetting,
} from './roll-layout.js'
import {
  BAND_KEYS,
  keyLabel,
  layoutChar,
  sharedAction,
  type BandAction,
  EDIT_KEY,
} from './keys.js'
import { exportBase, SONG_ITEMS } from './song-items.js'
import { VIEWS, type View } from './views.js'

/**
The smallest window tBand draws in. Smaller, it says so, and only Ctrl+C,
Ctrl+Z, Esc and key releases act.
*/
export const MIN_COLUMNS = 56
export const MIN_ROWS = 18
export const MINIMUM = { columns: MIN_COLUMNS, rows: MIN_ROWS } as const

export { VIEWS, type View } from './views.js'

/**
The Song screen's list of saved songs: what's typed into its filter and
the match the arrows point at.
*/
export type SongBrowser = {
  readonly songs: readonly SongEntry[]
  readonly filter: string
  readonly selected: number
}

/**
The rows of the Scenes screen: each scene, then adding an empty scene and
copying the one playing, while the song has room for another.
*/
export type SceneRow =
  { kind: 'scene'; index: number } | { kind: 'new' } | { kind: 'copy' }

export const sceneRows = (band: Band): SceneRow[] => {
  const { length } = band.song.scenes
  const rows: SceneRow[] = Array.from({ length }, (_, index) => ({
    kind: 'scene' as const,
    index,
  }))
  if (length < MAX_SCENES) {
    rows.push({ kind: 'new' }, { kind: 'copy' })
  }

  return rows
}

export type ControlsState = {
  readonly view: View
  readonly showHelp: boolean
  /**
  The help's page, while it is open.
  */
  readonly helpPage: number
  readonly mode: InputMode
  readonly soundParameter: number
  readonly songItem: number
  readonly convertItem: number
  /**
  The layer the Layers screen points at, counted from the oldest.
  */
  readonly layer: number
  /**
  The row the Scenes screen points at: a scene, or adding one.
  */
  readonly sceneItem: number
  /**
  The drum pad the Sound screen edits: the last one played.
  */
  readonly pad: PadId
  /**
  A clear, a delete or a quit waiting for a second press.
  */
  readonly confirm: 'track' | 'all' | 'layer' | 'scene' | 'quit' | undefined
  /**
  The list of saved songs, while it's open on the Song screen.
  */
  readonly browser: SongBrowser | undefined
  /**
  The song's new name as it's typed, while renaming.
  */
  readonly naming: string | undefined
  /**
  Where the piano roll of the selected track goes on the play screen.
  */
  readonly roll: RollSetting
  /**
  The sample sets the selected track can play, while ` has them open.
  */
  readonly sets: SetPickerState<SampleMode> | undefined
}

/**
What the Convert screen offers: a list of settings, changed with ← → and
run with Enter.
*/
export type ConvertControls = {
  readonly count: () => number
  readonly change: (item: number, direction: 1 | -1) => void
  readonly run: (item: number) => void
  /**
  Esc while it works: stop it. Returns whether there was anything to stop.
  */
  readonly cancel?: () => boolean
  /**
  What quitting now would lose: a take being recorded, or a conversion
  under way. Ctrl+C asks first while it says either.
  */
  readonly activity?: () => 'recording' | 'converting' | undefined
}

/**
What Ctrl+C says while the Convert screen is recording or converting: one
more Ctrl+C quits, and anything else keeps working.
*/
export const quitQuestion = (activity: 'recording' | 'converting'): string =>
  `${activity === 'recording' ? 'Recording' : 'Converting'}. Ctrl+C again quits`

export type ControlsOptions = {
  readonly band: Band
  readonly initialView?: View
  /**
  The Convert screen's settings and actions.
  */
  readonly convert?: ConvertControls
  readonly onQuit?: () => void
  /**
  Hand the terminal back to the shell (Ctrl+Z). The loop stops first.
  */
  readonly onSuspend?: () => void
  /**
  Where the piano roll starts: hidden unless given.
  */
  readonly initialRoll?: RollSetting
  /**
  The roll was moved with ~: keep the choice for next time.
  */
  readonly onRoll?: (setting: RollSetting) => void
  /**
  Where a roll set to `setting` would go in the window now, to say so when
  it doesn't fit.
  */
  readonly placeRoll?: (
    setting: RollSetting,
    room: { width: number; height: number }
  ) => RollPlacement['kind']
}

const REPEATING_NAMES = new Set(['up', 'down', 'left', 'right'])
const REPEATING_CHARS = new Set(['-', '='])

const isEditKey = (press: KeyPress): boolean =>
  press.ctrl && !press.meta && press.char === EDIT_KEY

/**
What a held key does only once while notes are edited: the rest repeats.
*/
const ONCE_WHILE_EDITING: ReadonlySet<string> = new Set([
  'delete',
  'backspace',
  'escape',
  'return',
  'tab',
  'i',
])

/**
What Shift makes of a key on a US keyboard, for terminals that send the
key and Shift rather than the character (the kitty protocol, as tBand asks
for it).
*/
const SHIFTED: Record<string, string> = {
  '1': '!',
  '2': '@',
  '3': '#',
  '4': '$',
  '5': '%',
  '6': '^',
  '7': '&',
  '8': '*',
  '9': '(',
  '0': ')',
  '-': '_',
  '=': '+',
  '[': '{',
  ']': '}',
  '\\': '|',
  ';': ':',
  "'": '"',
  ',': '<',
  '.': '>',
  '/': '?',
  '`': '~',
}

/**
The longest name the Song screen takes.
*/
export const MAX_NAME_LENGTH = 60

/**
The text a key press types: the character, shifted where the terminal sent
Shift on its own, or nothing for a key that types nothing.
*/
export const typedText = (input: string, key: Key): string => {
  // Control characters (Enter, Tab, Esc and the like) type nothing.
  const text = [...input].filter((char) => char >= ' ' && char !== '\u{7F}')
  if (text.length !== 1) {
    return text.join('')
  }

  const char = text[0]!
  // A kitty terminal that sends the text each key types has already
  // spent Shift on it: "/" typed with Shift+7 on a German keyboard is "/".
  if (key.eventType !== undefined && reportsKeyText() === true) {
    return char
  }

  const shifted = key.shift ? SHIFTED[char] : undefined
  if (shifted !== undefined) {
    return shifted
  }

  return key.shift === key.capsLock ? char : char.toUpperCase()
}

/**
Is this character a play key on the current track?
*/
const isPlayKey = (band: Band, char: string): boolean => {
  if (char.length !== 1) {
    return false
  }

  return band.trackState.sound.kind === 'drums'
    ? padForKey(char) !== undefined
    : slotForKey(char) !== undefined
}

/**
Turns key presses into band actions and keeps the screen's own state.
Kept out of React so keys that arrive together each see what the key
before them did.
*/
export class Controls {
  private state: ControlsState
  private readonly listeners = new Set<() => void>()
  private readonly band: Band
  private readonly tracker: KeyTracker
  private readonly accents = new Map<string, boolean>()
  private readonly convert: ControlsOptions['convert']
  private readonly onQuit: ControlsOptions['onQuit']
  private readonly onSuspend: ControlsOptions['onSuspend']
  private readonly placeRoll: ControlsOptions['placeRoll']
  private readonly onRoll: ControlsOptions['onRoll']
  private room = { width: 80, height: 24 }
  private helpPages = 1
  private picker: SetPicker<SampleMode> | undefined
  private confirmText: string | undefined
  private readonly confirm = new ConfirmTwice({
    onCancel: ({ message }) => {
      this.set({ confirm: undefined })
      this.band.unsay(message)
    },
  })

  constructor({
    band,
    initialView = 'play',
    convert,
    onQuit,
    onSuspend,
    initialRoll = 'off',
    placeRoll,
    onRoll,
  }: ControlsOptions) {
    this.onRoll = onRoll
    this.band = band
    this.convert = convert
    this.onQuit = onQuit
    this.onSuspend = onSuspend
    this.placeRoll = placeRoll
    this.state = {
      view: initialView,
      showHelp: false,
      helpPage: 0,
      mode: 'unknown',
      soundParameter: 0,
      songItem: 0,
      convertItem: 0,
      layer: Math.max(0, band.trackState.layers.length - 1),
      sceneItem: band.song.scene,
      pad: 'kick',
      confirm: undefined,
      browser: undefined,
      naming: undefined,
      roll: initialRoll,
      sets: undefined,
    }
    this.tracker = new KeyTracker({
      onDown: (key) => {
        const velocity = this.accents.get(key)
          ? ACCENT_VELOCITY
          : DEFAULT_VELOCITY
        if (
          !band.keyDown(key, velocity) ||
          band.trackState.sound.kind !== 'drums'
        ) {
          return
        }

        const pad = padForKey(key)?.id
        if (pad !== undefined && pad !== this.state.pad) {
          this.set({ pad })
        }
      },
      onUp(key) {
        band.keyUp(key)
      },
    })
  }

  getState = (): ControlsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  handleInput(input: string, key: Key): void {
    // Keys pressed together or quickly can arrive in one read, as "zx",
    // "z " or "Night bus\r": take them one at a time.
    const keys = splitKeys(input, key)
    if (keys.length > 1) {
      for (const [each, flags] of keys) {
        this.handleInput(each, flags)
      }

      return
    }

    // Every key, note keys and arrows too, answers or drops a question
    // waiting for a second press.
    this.confirm.key(this.askKey(input, key), key.eventType)

    // Behind the too-small screen, keys would act on what can't be seen.
    if (
      isTooSmall(
        { columns: this.room.width, rows: this.room.height },
        MINIMUM
      ) &&
      !tooSmallAllows(input, key, BAND_KEYS)
    ) {
      return
    }

    // The sample sets take the keys while they're open, but Ctrl+C and
    // Ctrl+Z, and a note's release still ends the note.
    if (this.picker?.isOpen) {
      this.setsKey(normalizeKey(input, key))
      return
    }

    // Typing a filter or a name takes every key but Ctrl+C and Ctrl+Z.
    if (
      (this.state.browser !== undefined || this.state.naming !== undefined) &&
      this.typing(input, key)
    ) {
      return
    }

    // While the help is open, ↑ ↓ Page Up and Page Down turn its pages,
    // when it has more than one, and nothing behind it acts.
    if (this.state.showHelp) {
      this.helpKey(input, key)
      return
    }

    // Page Up and Page Down move between sections on the Sound screen.
    if (key.pageUp || key.pageDown) {
      if (key.eventType !== 'release' && !key.ctrl && !key.meta) {
        this.section(key.pageUp ? -1 : 1)
      }

      return
    }

    // Delete (not Backspace) takes back a whole layer, like Shift+Backspace.
    this.handle(normalizeKey(input, key.delete ? { ...key, shift: true } : key))
  }

  /**
  What a MIDI keyboard plays (see `midiAction`), on every screen: it never
  does anything but play, so it sounds behind the help, the sample sets and
  a name being typed too, where the letters do other things.
  */
  handleMidi(event: MidiInputEvent): void {
    const { band } = this
    const action = midiAction(event)
    switch (action?.kind) {
      case 'play': {
        const { key, note, velocity, drums } = action
        // As a letter does, a note drops a question waiting for an answer.
        this.confirm.key(undefined)
        const played = band.noteOn(key, note, velocity, { drums })
        if (played?.kind === 'pad' && played.pad !== this.state.pad) {
          this.set({ pad: played.pad })
        }

        break
      }

      case 'letGo': {
        band.noteOff(action.key)
        break
      }

      case 'pedal': {
        band.pedal(action.down)
        break
      }

      case 'bend': {
        band.bend(action.semitones)
        break
      }

      case undefined: {
        break
      }
    }
  }

  /**
  A MIDI controller's button, on every screen. As a note does, it drops a
  question waiting for an answer.
  */
  pressButton(button: JamButton): void {
    this.confirm.key(undefined)
    if (button === 'previousTrack' || button === 'nextTrack') {
      const { track, song } = this.band
      const { length } = song.tracks
      const by = button === 'nextTrack' ? 1 : -1
      this.selectTrack((track + by + length) % length)
      return
    }

    this.band.pressButton(button)
  }

  /**
  Undo was held on a controller: clear the track. Holding it is the asking.
  */
  clearHeld(): void {
    this.confirm.key(undefined)
    this.band.clearTrack()
  }

  /**
  Which question a key would answer: \ the track's clear, | the clear of
  every track, Delete a layer or a scene on their screens.
  */
  private askKey(input: string, key: Key): string | undefined {
    const press = normalizeKey(
      input,
      key.delete ? { ...key, shift: true } : key
    )
    if (sharedAction(press) === 'quit') {
      return 'quit'
    }

    if (press.ctrl || press.meta) {
      return undefined
    }

    const action = sharedAction(press)
    if (action === 'clear') {
      return 'track'
    }

    if (press.char === '\\' && press.shift) {
      return 'all'
    }

    if (action === 'takeBackLayer') {
      const { view } = this.state
      return view === 'layers'
        ? 'layer'
        : view === 'scenes'
          ? 'scene'
          : undefined
    }

    return undefined
  }

  /**
  How many pages the help has in the window now, so ↑ ↓ turn them only when
  there is more than one.
  */
  setHelpPages(pages: number): void {
    this.helpPages = Math.max(1, pages)
    if (this.state.helpPage >= this.helpPages) {
      this.set({ helpPage: this.helpPages - 1 })
    }
  }

  /**
  ` : the sample sets the selected track can play, to hear as ↑ ↓ pass them
  and load with Enter. On bass, chords and lead, Tab picks how the set
  plays: pitched from the nearest slice, or a slice a key.
  */
  private openSets(): void {
    const { band } = this
    const { kind, sampleSet, sampleMode = 'pitched' } = band.trackState.sound
    const { track } = band
    band.stopPreview()
    this.picker?.close()
    this.picker = new SetPicker<SampleMode>({
      sampleRate: band.sampleRate,
      directory: slicesDirectory(),
      list: kind === 'drums' ? { only: 'hits' } : { first: 'instrument' },
      modes: kind === 'drums' ? [] : SAMPLE_MODES,
      closeKeys: ['`'],
      onChange: (sets) => {
        this.set({ sets })
      },
      preview(sound) {
        band.engine.now(
          sound === undefined
            ? { type: 'preview' }
            : { type: 'preview', track, sound }
        )
      },
    })
    this.picker.open({
      current: sampleSet,
      mode: kind === 'drums' ? undefined : sampleMode,
    })
  }

  private setsKey(press: KeyPress): void {
    const picker = this.picker!
    // Ctrl+C quits and Ctrl+Z suspends from here too, on the press only:
    // their release and auto-repeat mustn't quit or suspend again.
    if (press.ctrl && (press.char === 'c' || press.char === 'z')) {
      if (press.type === undefined || press.type === 'press') {
        picker.close()
        this.command(press)
      }

      return
    }

    if (press.type === 'release') {
      this.handle(press)
      return
    }

    const step = picker.key(press)
    if (step.kind === 'close') {
      picker.close()
      return
    }

    if (step.kind !== 'choose') {
      return
    }

    const { band } = this
    const sound = setSound(step.set, band.trackState.sound.kind)
    if (step.mode !== undefined) {
      sound.sampleMode = step.mode
    }

    const before = band.trackState.sound
    band.setSound(sound)
    if (band.trackState.sound === before) {
      picker.failed(step.set.name, band.message ?? "it can't be played")
      return
    }

    picker.close()
  }

  /**
  A key while the help is open: its page keys turn it, ? and Esc close it,
  Ctrl+C and Ctrl+Z work as ever, and a note's release still ends the note.
  Every other key does nothing, as the player can't see what it would do.
  */
  private helpKey(input: string, key: Key): void {
    if (!key.ctrl && !key.meta && helpOwnsKey(key, this.helpPages)) {
      const step = helpPageStep(key)
      if (step !== 0) {
        this.set({
          helpPage: turnHelpPage(this.state.helpPage, step, this.helpPages),
        })
      }

      return
    }

    const press = normalizeKey(input, key)
    if (press.type === 'release') {
      this.handle(press)
      return
    }

    // A held key's auto-repeat doesn't close the help again, or quit twice.
    if (press.type === 'repeat') {
      return
    }

    const action = sharedAction(press)
    if (
      action === 'help' ||
      action === 'silence' ||
      action === 'quit' ||
      action === 'suspend'
    ) {
      this.command(press)
    }
  }

  /**
  A key while the song list or the name line is open. Returns false for the
  keys that still work as usual: Ctrl+C quits and Ctrl+Z suspends.
  */
  private typing(input: string, key: Key): boolean {
    // A note held as the line opened still ends when its key comes up.
    if (key.eventType === 'release') {
      this.handle(normalizeKey(input, key))
      return true
    }

    const { browser, naming } = this.state
    if (key.ctrl && !key.meta) {
      const letter = input.toLowerCase()
      if (letter === 'c' || letter === 'z') {
        return false
      }

      // Ctrl+U empties the line, as in a shell.
      if (letter === 'u') {
        this.edit('')
      }

      return true
    }

    if (key.escape) {
      this.set({ browser: undefined, naming: undefined })
      if (naming !== undefined) {
        this.band.say(`Kept the name ${this.band.song.name}`)
      }

      return true
    }

    if (key.return) {
      if (browser === undefined) {
        this.finishRename()
      } else {
        this.openSelected()
      }

      return true
    }

    if (key.backspace || key.delete) {
      const text = browser?.filter ?? naming ?? ''
      this.edit([...text].slice(0, -1).join(''))
      return true
    }

    if (browser !== undefined && (key.upArrow || key.downArrow)) {
      this.moveInBrowser(key.upArrow ? -1 : 1, key.shift ? 5 : 1)
      return true
    }

    if (browser !== undefined && (key.pageUp || key.pageDown)) {
      this.moveInBrowser(key.pageUp ? -1 : 1, 5)
      return true
    }

    if (key.meta || key.tab) {
      return true
    }

    const typed = typedText(input, key)
    if (typed !== '') {
      const text = browser?.filter ?? naming ?? ''
      this.edit([...(text + typed)].slice(0, MAX_NAME_LENGTH).join(''))
    }

    return true
  }

  /**
  Put new text in the filter or the name line. A new filter goes back to its
  best match.
  */
  private edit(text: string): void {
    const { browser, naming } = this.state
    if (browser !== undefined) {
      if (text !== browser.filter) {
        this.set({
          browser: {
            ...browser,
            filter: text,
            selected: this.firstToOpen(filterSongs(browser.songs, text)),
          },
        })
      }
    } else if (naming !== undefined && text !== naming) {
      this.set({ naming: text })
      // A name that couldn't be used: its word goes once the name changes.
      if (this.confirmText !== undefined) {
        this.band.unsay(this.confirmText)
      }
    }
  }

  /**
  Where the song list starts: on the best match that isn't the song already
  open.
  */
  private firstToOpen(matches: readonly SongMatch[]): number {
    const open = path.resolve(this.band.songPath())
    return Math.max(
      0,
      matches.findIndex(({ entry }) => path.resolve(entry.file) !== open)
    )
  }

  private moveInBrowser(direction: 1 | -1, step: number): void {
    const { browser } = this.state
    if (browser === undefined) {
      return
    }

    const count = filterSongs(browser.songs, browser.filter).length
    const selected = Math.min(
      Math.max(0, count - 1),
      Math.max(0, browser.selected + direction * step)
    )
    if (selected !== browser.selected) {
      this.set({ browser: { ...browser, selected } })
    }
  }

  /**
  The song list's Enter: open the chosen song.
  */
  private openSelected(): void {
    const { browser } = this.state
    if (browser === undefined) {
      return
    }

    const match = filterSongs(browser.songs, browser.filter)[browser.selected]
    if (match === undefined) {
      this.band.say(
        browser.songs.length === 0
          ? 'No saved songs yet'
          : `No song matches "${browser.filter}"`
      )
      return
    }

    this.set({ browser: undefined })
    try {
      this.band.open(match.entry.file)
      this.set({ layer: this.newestLayer() })
    } catch (error) {
      this.band.say(
        `Couldn't open ${match.entry.name}: ${(error as Error).message}`
      )
    }
  }

  /**
  The name line's Enter: rename the song, or stay open to try another name.
  */
  private finishRename(): void {
    const { naming } = this.state
    if (naming === undefined) {
      return
    }

    if (this.band.rename(naming)) {
      this.set({ naming: undefined })
    } else {
      this.confirmText = this.band.message
    }
  }

  handle(press: KeyPress): void {
    if (press.char === '' && press.name === undefined) {
      return
    }

    if (isEditKey(press)) {
      if (press.type === undefined || press.type === 'press') {
        this.toggleEditing()
      }

      return
    }

    if (this.editKey(press)) {
      return
    }

    if (!press.ctrl && !press.meta && isPlayKey(this.band, press.char)) {
      if (press.type !== 'release') {
        this.accents.set(press.char, press.shift)
      }

      this.tracker.handle(press.char, press.type)
      this.syncMode()
      return
    }

    if (press.type === 'release') {
      return
    }

    if (press.type === 'repeat') {
      if (
        REPEATING_NAMES.has(press.name ?? '') ||
        REPEATING_CHARS.has(press.char)
      ) {
        this.command(press)
      }

      return
    }

    if (press.type === undefined) {
      this.tracker.noteLegacyInput()
    }

    this.syncMode()
    this.command(press)
  }

  /**
  While notes are edited, the editor's keys come before what they do otherwise,
  play keys among them. The others work as ever.
  */
  private editKey(press: KeyPress): boolean {
    if (
      !this.band.editor.active ||
      press.type === 'release' ||
      press.ctrl ||
      press.meta
    ) {
      return false
    }

    const once = ONCE_WHILE_EDITING.has(press.name ?? press.char)
    return (press.type === 'repeat' && once) || this.band.editKey(press)
  }

  /**
  Ctrl+E: edit the track's notes on the play screen's roll, or stop.
  */
  private toggleEditing(): void {
    const { browser, naming } = this.state
    if (browser !== undefined || naming !== undefined || this.picker?.isOpen) {
      return
    }

    if (!this.band.editor.active) {
      this.showView('play')
    }

    this.band.editNotes()
  }

  dispose(): void {
    this.confirm.dispose()
    this.picker?.close()
    this.tracker.releaseAll()
    this.tracker.dispose()
    this.listeners.clear()
  }

  set(change: Partial<ControlsState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private syncMode(): void {
    if (this.tracker.mode !== this.state.mode) {
      this.set({ mode: this.tracker.mode })
    }
  }

  private openView(view: View): void {
    this.showView(this.state.view === view ? 'play' : view)
  }

  private showView(view: View): void {
    // The piano roll is on the play screen.
    if (view !== 'play' && this.band.editor.active) {
      this.band.editNotes()
    }

    this.set({
      view,
      showHelp: false,
      browser: undefined,
      naming: undefined,
      soundParameter: view === 'sound' ? 0 : this.state.soundParameter,
      // The Layers screen starts on the newest take, and the Scenes screen
      // on the scene playing.
      layer: view === 'layers' ? this.newestLayer() : this.state.layer,
      sceneItem:
        view === 'scenes' ? this.band.song.scene : this.state.sceneItem,
    })
  }

  /**
  The row the Scenes screen points at, kept inside the rows as scenes come
  and go.
  */
  selectedSceneRow(): number {
    return Math.min(this.state.sceneItem, sceneRows(this.band).length - 1)
  }

  private newestLayer(): number {
    return Math.max(0, this.band.trackState.layers.length - 1)
  }

  /**
  The layer the Layers screen points at, kept inside the track's layers as
  takes come and go.
  */
  selectedLayer(): number {
    return Math.min(this.state.layer, this.newestLayer())
  }

  private command(press: KeyPress): void {
    const action = sharedAction(press)
    if (action !== undefined) {
      this.shared(action, press)
      return
    }

    if (press.ctrl) {
      return
    }

    switch (press.name) {
      case 'tab': {
        // Tab walks the screens, Play first; typing in the song name or the
        // song list never gets here (see typing).
        const count = VIEWS.length
        const at = VIEWS.indexOf(this.state.view)
        this.showView(VIEWS[(at + (press.shift ? count - 1 : 1)) % count]!)
        return
      }

      case 'up':
      case 'down': {
        this.vertical(press.name === 'up' ? -1 : 1, press.shift)
        return
      }

      case 'left':
      case 'right': {
        this.horizontal(press.name === 'left' ? -1 : 1, press.shift)
        return
      }

      case 'backspace':
      case 'escape':
      case 'return':
      case 'space':
      case undefined: {
        break
      }
    }

    // In another keyboard layout, some keys do the job of other QWERTY keys.
    const char = layoutChar(press)
    if (char !== undefined) {
      this.character({ ...press, char })
    }
  }

  /**
  The actions tBand shares with the other apps, on the same keys.
  */
  private shared(action: BandAction, press: KeyPress): void {
    const { band } = this
    switch (action) {
      case 'record': {
        if (this.state.view === 'song') {
          this.songAction()
        } else if (this.state.view === 'convert' && this.convert) {
          this.convert.run(this.state.convertItem)
        } else if (this.state.view === 'layers') {
          band.muteLayer(this.selectedLayer())
        } else if (this.state.view === 'scenes') {
          this.sceneAction()
        } else {
          band.record()
        }

        break
      }

      case 'playStop': {
        band.playStop()
        break
      }

      case 'takeBackNote': {
        // On the Song screen, Backspace takes back key changes, and on the
        // Scenes screen, scene changes.
        if (this.state.view === 'song') {
          band.undoKey()
        } else if (this.state.view === 'scenes') {
          band.undoScene()
          this.set({ sceneItem: this.selectedSceneRow() })
        } else {
          band.undo()
        }

        break
      }

      case 'takeBackLayer': {
        if (this.state.view === 'layers') {
          this.deleteLayer(press.type)
        } else if (this.state.view === 'scenes') {
          this.deleteScene(press.type)
        } else {
          band.undoLayer()
        }

        break
      }

      case 'bringBack': {
        if (this.band.editor.active) {
          this.band.editKey({ char: 'y' })
          break
        }

        this.bringBack()
        break
      }

      case 'clear': {
        this.clear('track', press.type)
        break
      }

      case 'tempoDown':
      case 'tempoUp': {
        const step = press.shift ? 5 : 1
        band.setTempo(band.song.tempo + (action === 'tempoDown' ? -step : step))
        break
      }

      case 'tapTempo': {
        band.tap()
        break
      }

      case 'click': {
        band.toggleMetronome()
        break
      }

      case 'quantize': {
        band.cycleQuantize()
        break
      }

      case 'snapLoop': {
        band.snapTrack()
        break
      }

      case 'exportMidi': {
        void band.exportScene(exportBase(band))
        break
      }

      case 'sampleSets': {
        this.openSets()
        break
      }

      case 'help': {
        this.set({ showHelp: !this.state.showHelp, helpPage: 0 })
        break
      }

      case 'silence': {
        if (this.state.showHelp) {
          // Esc closes the help, back to the screen it was open over.
          this.set({ showHelp: false })
        } else if (this.state.view === 'play') {
          band.releaseAll({ pedal: true })
          band.engine.now({ type: 'allOff', hard: true })
          // Esc also hides the problems showing; the help still lists them.
          band.say(
            band.dismissProblems()
              ? 'Silenced; ? lists the problems still standing'
              : 'Silenced'
          )
        } else if (this.state.view === 'convert' && this.convert?.cancel?.()) {
          // Stopped the conversion; the screen stays.
        } else {
          band.stopPreview()
          this.set({ view: 'play' })
        }

        break
      }

      case 'suspend': {
        this.suspend()
        break
      }

      case 'quit': {
        this.quit(press.type)
        break
      }
    }
  }

  private selectTrack(index: number): void {
    this.band.selectTrack(index)
    this.set({
      soundParameter: Math.min(
        this.state.soundParameter,
        this.parameterCount() - 1
      ),
      layer: this.newestLayer(),
    })
  }

  /**
  Ctrl+Y: bring back what Backspace or Delete took back. Key changes and
  scene changes can only be taken back for now.
  */
  private bringBack(): void {
    const { band } = this
    if (this.state.view === 'song') {
      band.say(
        `${keyLabel('bringBack')} brings back notes and layers, not key changes`
      )
    } else if (this.state.view === 'scenes') {
      band.say(
        `${keyLabel('bringBack')} brings back notes and layers, not scenes`
      )
    } else {
      const layer = band.bringBack()
      if (layer !== undefined && this.state.view === 'layers') {
        this.set({ layer })
      }
    }
  }

  /**
  The Layers screen's Delete: remove the chosen layer, on a second press.
  */
  private deleteLayer(type: KeyPress['type']): void {
    const { band } = this
    const { length } = band.trackState.layers
    if (length === 0) {
      band.say('Nothing recorded on this track yet')
      return
    }

    const index = this.selectedLayer()
    this.ask(
      'layer',
      `Press Delete again to delete layer ${index + 1} of ${length}`,
      () => {
        band.deleteLayer(index)
        this.set({ layer: Math.min(index, this.newestLayer()) })
      },
      type
    )
  }

  /**
  Ctrl+C: quit at once, unless the Convert screen is recording or
  converting, which quitting would drop. Then ask first, as tSampler does
  with a take it hasn't saved: a second Ctrl+C quits, and any other key, or
  three seconds, takes the question back and the work goes on.
  */
  private quit(type: KeyPress['type']): void {
    const activity = this.convert?.activity?.()
    if (activity === undefined) {
      this.onQuit?.()
      return
    }

    this.ask(
      'quit',
      quitQuestion(activity),
      () => {
        this.onQuit?.()
      },
      type
    )
  }

  /**
  Ask before a clear or a delete: the question shows until the same key
  comes again (and the action runs), another key is pressed, or three
  seconds pass. Auto-repeat never answers it.
  */
  private ask(
    which: NonNullable<ControlsState['confirm']>,
    message: string,
    action: () => void,
    type: KeyPress['type']
  ): void {
    const result = this.confirm.ask(
      which,
      message,
      () => {
        this.set({ confirm: undefined })
        action()
      },
      type
    )
    if (result !== 'asked') {
      return
    }

    this.set({ confirm: which })
    // It stays while the question waits for its second press.
    this.band.say(message, { stay: true })
  }

  /**
  The Scenes screen's Enter: go to the chosen scene, or add one.
  */
  private sceneAction(): void {
    const row = sceneRows(this.band)[this.selectedSceneRow()]
    if (row === undefined) {
      return
    }

    if (row.kind === 'scene') {
      this.band.goToScene(row.index)
      return
    }

    const added = this.band.addScene(row.kind === 'copy')
    if (added !== undefined) {
      // Point at the new scene, so Enter goes to it.
      this.set({ sceneItem: added })
    }
  }

  /**
  The Scenes screen's Delete: delete the chosen scene, on a second press.
  */
  private deleteScene(type: KeyPress['type']): void {
    const { band } = this
    const row = sceneRows(band)[this.selectedSceneRow()]
    if (row?.kind !== 'scene') {
      band.say('Pick a scene to delete')
      return
    }

    if (band.song.scenes.length === 1) {
      band.say('A song keeps at least one scene')
      return
    }

    this.ask(
      'scene',
      `Press Delete again to delete scene ${row.index + 1}`,
      () => {
        band.deleteScene(row.index)
        this.set({
          sceneItem: Math.min(row.index, band.song.scenes.length - 1),
        })
      },
      type
    )
  }

  /**
  \ clears the track and | every track, each on a second press.
  */
  private clear(which: 'track' | 'all', type: KeyPress['type']): void {
    const { band } = this
    const message =
      which === 'all'
        ? band.song.scenes.length > 1
          ? `Press | again to clear every track and the loop length of scene ${band.song.scene + 1}`
          : 'Press | again to clear every track and the loop length'
        : String.raw`Press \ again to clear the ${band.trackLabel(band.track).toLowerCase()} track`
    this.ask(
      which,
      message,
      () => {
        if (which === 'all') {
          band.clearAll()
        } else {
          band.clearTrack()
        }
      },
      type
    )
  }

  private character(press: KeyPress): void {
    const { band } = this
    switch (press.char) {
      case '1':
      case '2':
      case '3':
      case '4': {
        this.selectTrack(Number(press.char) - 1)
        break
      }

      case '6': {
        band.toggleMute()
        break
      }

      case '7': {
        band.toggleSolo()
        break
      }

      case '9': {
        // Plain 9 exports (a shared key); ( changes the scale.
        if (press.shift) {
          band.cycleScale()
        }

        break
      }

      case '[':
      case ']': {
        // On the Sound screen { } (Shift) jump between sections.
        if (press.shift && this.state.view === 'sound') {
          this.section(press.char === '[' ? -1 : 1)
        } else {
          band.shiftOctave(press.char === '[' ? -1 : 1)
        }

        break
      }

      case 'l': {
        if (this.state.view === 'sound') {
          this.resetParameter()
        }

        break
      }

      case ',':
      case '.': {
        band.stepSound(press.char === ',' ? -1 : 1)
        break
      }

      case 'o': {
        this.openView('sound')
        break
      }

      case 'k': {
        this.openView('song')
        break
      }

      case 'i': {
        this.openView('convert')
        break
      }

      case ';': {
        this.openView('layers')
        break
      }

      case "'": {
        // " (Shift+') picks the next scene, at the next bar.
        if (press.shift) {
          band.stepScene()
        } else {
          this.openView('scenes')
        }

        break
      }

      case '\\': {
        // Shift+\ is |: the shared \ clears one track, this clears them all.
        if (press.shift) {
          this.clear('all', press.type)
        }

        break
      }

      case 'p': {
        band.audition(this.state.pad)
        break
      }

      case '`': {
        // Plain ` picks a sample set (a shared key); ~ places the roll.
        if (!press.shift) {
          break
        }

        if (this.band.editor.active) {
          this.band.editNotes()
        } else {
          this.cycleRoll()
        }

        break
      }

      default: {
        break
      }
    }
  }

  /**
  The window's size as last drawn, for saying where the piano roll went.
  */
  setRoom(room: { width: number; height: number }): void {
    this.room = room
  }

  /**
  Show the piano roll below the keys, then beside them, then hide it, and
  say where it went.
  */
  private cycleRoll(): void {
    const roll = nextRollSetting(this.state.roll)
    this.set({ roll })
    this.onRoll?.(roll)
    if (roll === 'off') {
      this.band.say('Piano roll hidden')
      return
    }

    const placed = this.placeRoll?.(roll, this.room) ?? roll
    if (placed === 'hidden') {
      this.band.say('No room for the piano roll: make the window taller')
    } else if (placed === roll) {
      this.band.say(`Piano roll ${roll} the keys`)
    } else {
      this.band.say(`Piano roll ${placed} the keys: no room ${roll} them`)
    }
  }

  private parameterCount(): number {
    return parametersFor(this.band.trackState.sound, this.state.pad).length
  }

  private vertical(direction: 1 | -1, big: boolean): void {
    const { view } = this.state
    if (view === 'sound') {
      const count = this.parameterCount()
      const step = big ? 4 : 1
      this.set({
        soundParameter: Math.min(
          count - 1,
          Math.max(0, this.state.soundParameter + direction * step)
        ),
      })
      return
    }

    if (view === 'song') {
      const count = SONG_ITEMS.length
      this.set({ songItem: (this.state.songItem + direction + count) % count })
      return
    }

    if (view === 'convert') {
      const count = this.convert?.count() ?? 1
      this.set({
        convertItem: (this.state.convertItem + direction + count) % count,
      })
      return
    }

    if (view === 'layers') {
      const layer = this.selectedLayer() + direction * (big ? 4 : 1)
      this.set({ layer: Math.min(this.newestLayer(), Math.max(0, layer)) })
      return
    }

    if (view === 'scenes') {
      const count = sceneRows(this.band).length
      this.set({
        sceneItem: (this.selectedSceneRow() + direction + count) % count,
      })
      return
    }

    // Play screen: ↑ ↓ is the space macro.
    const state = this.band.trackState
    this.band.setMacro('space', state.space - direction * (big ? 0.2 : 0.05))
  }

  /**
  The Sound screen's `{` `}`: to the next section, or back to the start of
  this one and then the one before.
  */
  private section(direction: 1 | -1): void {
    if (this.state.view !== 'sound') {
      return
    }

    const parameters = parametersFor(this.band.trackState.sound, this.state.pad)
    this.set({
      soundParameter: sectionStep(
        parameters,
        this.state.soundParameter,
        direction
      ),
    })
  }

  /**
  The Sound screen's `l`: put the selected setting back to the value the
  sound was saved with.
  */
  private resetParameter(): void {
    const { band } = this
    const { sound } = band.trackState
    const parameter = parametersFor(sound, this.state.pad)[
      this.state.soundParameter
    ]
    if (!parameter) {
      return
    }

    const name = parameterName(parameter)
    const saved = band.savedSound()
    if (!saved) {
      band.say(`${sound.name} isn't a saved sound, so ${name} has no default`)
      return
    }

    const before = parameter.format(sound)
    parameter.copy(sound, saved)
    band.soundEdited()
    const after = parameter.format(sound)
    band.say(
      before === after
        ? `${name} is already ${after}, as ${sound.name} has it`
        : `${name} back to ${after} (was ${before})`
    )
  }

  private horizontal(direction: 1 | -1, big: boolean): void {
    const { view } = this.state
    if (view === 'sound') {
      const parameter = parametersFor(
        this.band.trackState.sound,
        this.state.pad
      )[this.state.soundParameter]
      if (parameter) {
        parameter.change(this.band.trackState.sound, direction, big)
        this.band.soundEdited()
      }

      return
    }

    if (view === 'song') {
      const item = SONG_ITEMS[this.state.songItem]
      if (item?.change) {
        item.change(this.band, direction, big)
        this.band.changed()
      }

      return
    }

    if (view === 'convert') {
      this.convert?.change(this.state.convertItem, direction)
      return
    }

    if (view === 'layers') {
      // ← mutes the layer and → turns it back on; Enter flips it.
      this.band.muteLayer(this.selectedLayer(), direction < 0)
      return
    }

    if (view === 'scenes') {
      return
    }

    const state = this.band.trackState
    this.band.setMacro('tone', state.tone + direction * (big ? 0.2 : 0.05))
  }

  /**
  Ctrl+Z: stop the loop and every note, so nothing hangs or catches up
  while the program is stopped, then let the shell have the terminal.
  */
  private suspend(): void {
    if (this.onSuspend === undefined) {
      return
    }

    const { band } = this
    band.releaseAll({ pedal: true })
    // Releases that happen while suspended never arrive.
    this.tracker.releaseAll()
    if (band.looper.running) {
      band.looper.stop()
    }

    band.engine.now({ type: 'allOff', hard: true })
    this.onSuspend()
  }

  private songAction(): void {
    const item = SONG_ITEMS[this.state.songItem]
    // The keys type from now on: end any note still held, so none hangs.
    if (item?.opens !== undefined) {
      this.tracker.releaseAll()
    }

    if (item?.opens === 'rename') {
      this.set({ naming: this.band.song.name })
      return
    }

    if (item?.opens === 'browse') {
      const songs = savedSongs()
      if (songs.length === 0) {
        this.band.say('No saved songs yet')
        return
      }

      this.set({
        browser: {
          songs,
          filter: '',
          selected: this.firstToOpen(filterSongs(songs, '')),
        },
      })
      return
    }

    // On a setting, Enter does nothing: ← → change it.
    if (item?.action) {
      try {
        item.action(this.band)
      } catch (error) {
        this.band.say(`${item.label} failed: ${(error as Error).message}`)
      }
    }
  }
}
