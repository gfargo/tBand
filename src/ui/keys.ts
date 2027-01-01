import {
  actionFor,
  actionKeyLabel,
  formatBinding,
  keyMap,
  matchesBinding,
  type ActionKeys,
  type KeyBinding,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import {
  currentLayout,
  LAYOUT_ROWS,
  PLAY_ROWS,
  type Layout,
} from '../band/layout.js'

/**
The keys tBand shares with the other apps (tPiano, tDrums, tBass, tSampler
and tSynth): Enter records, Space plays, Backspace and Delete take back,
Ctrl+Y brings back, \ clears, - = change the tempo, 0 taps it, 5 turns the
click on and off, 8 picks a grid for new notes, * snaps the track's notes
to it, 9 exports, ` picks a sample set, ? and / show the help, Esc
silences, Ctrl+Z suspends and Ctrl+C quits. tBand's own keys that were on
some of these moved to the same key with Shift: ( changes the scale, ~
places the piano roll, and " (Shift and the Scenes screen's ') picks the
next scene.
*/
export const BAND_KEYS = keyMap({
  exportMidi: { label: 'Export the scene as MIDI and WAV' },
  sampleSets: { label: 'Pick a sample set for the selected track' },
  snapLoop: { label: "Snap the track's notes to the grid" },
})

/**
The shared actions tBand has keys for: every one.
*/
export type BandAction = SharedAction

/**
The shared action a key press stands for, if any.
*/
export const sharedAction = (press: KeyPress): BandAction | undefined =>
  // Alt+key does what the key does, for Mac terminals that send Alt with each key.
  actionFor(BAND_KEYS, press)

/**
How the help screen writes the keys for shared actions, one after another.
*/
export const keysFor = (...actions: SharedAction[]): string =>
  actions
    .flatMap((action) => BAND_KEYS[action]?.keys.slice(0, 1) ?? [])
    .map((binding) => formatBinding(binding))
    .join(' ')

/**
The key a shared action has now, for a footer or a message: the user's key
when the keys setting moved it, else the default.
*/
export const keyLabel = (action: SharedAction): string =>
  actionKeyLabel(BAND_KEYS, action, { first: true })

const chars = (text: string, shift?: boolean) =>
  [...text].map((char) => ({ char, shift }))

/**
The key, with Ctrl, that edits notes on the piano roll, as in every app that
has one.
*/
export const EDIT_KEY = 'e'

/**
The keys only tBand has, for checking that none of them lands on a shared
one.
*/
export const APP_KEYS: Record<string, ActionKeys> = {
  play: {
    keys: chars(PLAY_ROWS.join('')),
    label: 'Play (Shift: accent)',
  },
  track: { keys: chars('1234'), label: 'Pick a track' },
  nextScreen: { keys: [{ name: 'tab' }], label: 'Next screen (Shift: back)' },
  editNotes: {
    keys: [{ char: EDIT_KEY, ctrl: true }],
    label: "Edit the track's notes on the piano roll",
  },
  muteSolo: { keys: chars('67', false), label: 'Mute / solo' },
  scale: { keys: chars('9', true), label: 'Change the scale' },
  clearAll: {
    keys: [{ char: '\\', shift: true }],
    label: 'Clear every track in the scene (press twice)',
  },
  octave: { keys: chars('[]', false), label: 'Octave down / up' },
  section: { keys: chars('[]', true), label: 'Section (Sound)' },
  kit: { keys: chars(',.'), label: 'Change the kit' },
  screens: { keys: chars('oki'), label: 'Sound, Song, Convert' },
  layers: { keys: chars(';'), label: 'The Layers screen' },
  scenes: { keys: chars("'", false), label: 'The Scenes screen' },
  nextScene: {
    keys: chars("'", true),
    label: 'Next scene, on the next bar',
  },
  roll: {
    keys: chars('`', true),
    label: 'Piano roll below or beside the keys, or off',
  },
  pad: { keys: chars('p'), label: 'Hear the pad (Sound)' },
  reset: { keys: chars('l'), label: 'Reset (Sound)' },
  arrows: {
    keys: [
      { name: 'up' },
      { name: 'down' },
      { name: 'left' },
      { name: 'right' },
    ],
    label: 'Tone, space, or move',
  },
}

/**
A key that does another key's job in a layout, and how the help writes it
where that differs from how the shared key map would.
*/
type MovedKey = KeyBinding & { label?: string }

/**
TBand's own keys that move in a keyboard layout, because the layout's play
keys land on them: each QWERTY key with the key that does its job instead.
On AZERTY the comma plays, so the kit is on the keys where QWERTY has , and
. (; and :), and the Layers screen moves to M, where QWERTY has ;. On
Dvorak the play keys take O K I ; ' , . and P, so those jobs move to the
letters in the same places or to free ones. QWERTZ only swaps Y and Z, which
no other key uses.
*/
export const MOVED_KEYS: Readonly<
  Record<Layout, Readonly<Record<string, MovedKey>>>
> = {
  qwerty: {},
  qwertz: {},
  azerty: {
    ',': { char: ';', shift: false },
    // : reads as Shift+;, as it does on a US keyboard.
    '.': { char: ';', shift: true, label: ':' },
    ';': { char: 'm' },
  },
  dvorak: {
    o: { char: 'r' },
    k: { char: 't' },
    i: { char: 'c' },
    ';': { char: 's' },
    "'": { char: 'n' },
    ',': { char: 'w' },
    '.': { char: 'v' },
    p: { char: 'z' },
  },
}

const withoutLabel = (moved: MovedKey | undefined): KeyBinding | undefined => {
  if (moved === undefined) {
    return undefined
  }

  const { label: _label, ...binding } = moved
  return binding
}

/**
Where a QWERTY binding is in a layout. A key that moved keeps the Shift of
the binding unless the move says otherwise, so Shift+' moves with ' (onto
Shift+N on Dvorak).
*/
const movedBinding = (
  binding: KeyBinding,
  moved: Readonly<Record<string, MovedKey>>
): KeyBinding => {
  const to = binding.char === undefined ? undefined : moved[binding.char]
  if (to === undefined) {
    return binding
  }

  const { shift, ...rest } = withoutLabel(to)!
  const keepShift = shift ?? binding.shift
  return keepShift === undefined ? rest : { ...rest, shift: keepShift }
}

/**
The character Shift types on the keys tBand puts a second job on, on a US
keyboard.
*/
const US_SHIFTED: Readonly<Record<string, string>> = {
  "'": '"',
  '`': '~',
  '9': '(',
}

/**
How the help and footers write a QWERTY key pressed with Shift in a
layout: `"` for Shift+', or `Shift+N` on Dvorak.
*/
export const layoutShiftKey = (
  qwerty: string,
  layout: Layout = currentLayout()
): string => {
  const moved = MOVED_KEYS[layout][qwerty]
  if (moved === undefined) {
    return US_SHIFTED[qwerty] ?? formatBinding({ char: qwerty, shift: true })
  }

  const { label: _label, ...binding } = moved
  return formatBinding({ ...binding, shift: true })
}

/**
The QWERTY key whose job a press does in a layout: the press itself, the
key that moved onto it, or nothing for a key whose job moved away.
*/
export const layoutChar = (
  press: KeyPress,
  layout: Layout = currentLayout()
): string | undefined => {
  const moved = MOVED_KEYS[layout]
  for (const [qwerty, binding] of Object.entries(moved)) {
    if (matchesBinding(binding, press)) {
      return qwerty
    }
  }

  return Object.hasOwn(moved, press.char) ? undefined : press.char
}

/**
How the help and footers write the key that does a QWERTY key's job in a
layout: `O`, or `R` on Dvorak.
*/
export const layoutKey = (
  qwerty: string,
  layout: Layout = currentLayout()
): string => {
  const moved = MOVED_KEYS[layout][qwerty]
  return moved?.label ?? formatBinding(moved ?? { char: qwerty })
}

/**
TBand's own keys in a layout: its play keys, and the keys that moved for
them. Every layout's keys are checked against each other and the shared
ones, so no play key does two jobs.
*/
export const appKeysFor = (layout: Layout): Record<string, ActionKeys> => {
  const moved = MOVED_KEYS[layout]
  return Object.fromEntries(
    Object.entries(APP_KEYS).map(([action, entry]) => [
      action,
      {
        ...entry,
        keys:
          action === 'play'
            ? chars(LAYOUT_ROWS[layout].join(''))
            : entry.keys.map((binding) => movedBinding(binding, moved)),
      },
    ])
  )
}
