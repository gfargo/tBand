import {
  formatBinding,
  keyMap,
  matchesBinding,
  type ActionKeys,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { PLAY_ROWS } from '../band/layout.js'

/**
The keys tBand shares with the other apps (tPiano, tDrums, tBass, tSampler
and tSynth): Enter records, Space plays, Backspace and Delete take back,
Ctrl+Y brings back, \ clears, - = change the tempo, 0 taps it, 5 turns the
click on and off, 8 picks a grid for new notes, * snaps the track's notes
to it, ? shows the help, Esc silences, Ctrl+Z suspends and Ctrl+C quits.
tBand's 9 changes the scale, so saving MIDI stays on the Song screen
instead of the shared 9. Sample sets are in each track's sound list, on , and
., so ` keeps the piano roll instead of opening a set picker. Plain / picks
the next scene, so the help is on ? alone instead of the shared ? and /.
*/
export const BAND_KEYS = keyMap({
  exportMidi: undefined,
  sampleSets: undefined,
  snapLoop: { label: "Snap the track's notes to the grid" },
  help: { keys: [{ char: '/', shift: true }] },
})

/**
The shared actions tBand has keys for: every one but saving MIDI and the
set picker.
*/
export type BandAction = Exclude<SharedAction, 'exportMidi' | 'sampleSets'>

/**
The shared action a key press stands for, if any.
*/
export const sharedAction = (press: KeyPress): BandAction | undefined => {
  for (const [action, { keys }] of Object.entries(BAND_KEYS)) {
    if (keys.some((binding) => matchesBinding(binding, press))) {
      return action as BandAction
    }
  }

  return undefined
}

/**
How the help screen writes the keys for shared actions, one after another.
*/
export const keysFor = (...actions: SharedAction[]): string =>
  actions
    .flatMap((action) => BAND_KEYS[action]?.keys.slice(0, 1) ?? [])
    .map((binding) => formatBinding(binding))
    .join(' ')

const chars = (text: string, shift?: boolean) =>
  [...text].map((char) => ({ char, shift }))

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
  nextTrack: { keys: [{ name: 'tab' }], label: 'Next track (Shift: back)' },
  muteSolo: { keys: chars('67', false), label: 'Mute / solo' },
  scale: { keys: chars('9', false), label: 'Change the scale' },
  clearAll: {
    keys: [{ char: '\\', shift: true }],
    label: 'Clear every track in the scene (press twice)',
  },
  octave: { keys: chars('[]', false), label: 'Octave down / up' },
  section: { keys: chars('[]', true), label: 'Section (Sound)' },
  kit: { keys: chars(',.'), label: 'Change the kit' },
  screens: { keys: chars('oki'), label: 'Sound, Song, Convert' },
  layers: { keys: chars(';'), label: 'The Layers screen' },
  scenes: { keys: chars("'"), label: 'The Scenes screen' },
  nextScene: {
    keys: chars('/', false),
    label: 'Next scene, on the next bar',
  },
  roll: {
    keys: chars('`', false),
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
