import React from 'react'
import { appHelp, type AppHelp } from '@gfargo/tsoundkit/app-help'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import { HelpScreen } from '@gfargo/tsoundkit/ink'
import {
  currentLayout,
  keyAt,
  LAYOUT_ROWS,
  type Layout,
} from '../band/layout.js'
import { BAND_KEYS, keysFor, layoutKey, layoutShiftKey } from './keys.js'
import { ink } from './theme.js'

/**
The help line for 5, 8 and *: the click, the grid new notes snap to, and
snapping the notes already on the track to it. The help screen adds the
grid it's on now.
*/
const GRID_ENTRY = 'click, grid, snap'

const gridEntry = (quantize: string | undefined): string =>
  quantize === undefined ? GRID_ENTRY : `click, grid ${quantize}, snap`

type HelpSections = ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
>

/**
Every key, in four groups, for a keyboard layout. The keys tBand shares with
the other apps (tPiano, tDrums, tBass, tSampler and tSynth) are written from
the shared key map, so the help always names the keys that work; the play
keys, the pads and tBand's own keys are the layout's. Letter keys are
written as capitals, as the shared key map writes them. Labels stay short
enough for two columns, so the help is one page at 80 by 24.
*/
export const helpSectionsFor = (layout: Layout): HelpSections => {
  const key = (qwerty: string) => layoutKey(qwerty, layout)
  const rows = LAYOUT_ROWS[layout]
    .map((letters) =>
      [letters[0]!, letters.at(-1)!]
        .map((letter) => letter.toUpperCase())
        .join('–')
    )
    .join(' ')
  const pads = (letters: string) =>
    [...letters].map((letter) => keyAt(letter, layout).toUpperCase()).join(' ')
  return [
    [
      'Play',
      [
        [rows, 'play (⇧ accent)'],
        ['1–4', 'pick a track'],
        [`${key(',')} ${key('.')}`, 'kit or set, heard'],
        ['[ ]', 'octave'],
        ['← → ↑ ↓', 'tone, space (⇧ more)'],
        ['6 7 Ctrl+E', 'mute, solo, edit'],
        [key('p'), 'hear the last pad'],
        [`${keysFor('sampleSets')}  ~`, 'sample sets, roll'],
      ],
    ],
    [
      'Loop',
      [
        [keysFor('record'), 'rec / close / overdub'],
        [keysFor('playStop'), 'play / stop'],
        [keysFor('takeBackNote'), 'take back a note'],
        ['Delete', 'take back a layer'],
        [keysFor('bringBack'), 'bring back'],
        [`${keysFor('clear')}  |`, 'clear track / all (×2)'],
        [
          `${keysFor('tempoDown', 'tempoUp')}  ${keysFor('tapTempo')}`,
          'tempo (⇧ ±5), tap',
        ],
        [keysFor('click', 'quantize', 'snapLoop'), GRID_ENTRY],
        [`${keysFor('exportMidi')}  (`, 'export scene, scale'],
      ],
    ],
    [
      'Screens',
      [
        ['Tab', 'next screen (⇧ back)'],
        [key('o'), 'Sound: shape the sound'],
        [key('k'), 'Song: name, open, save'],
        [key('i'), 'Convert: audio, MIDI'],
        [key(';'), 'Layers: mute, delete'],
        [key("'"), 'Scenes: add, switch'],
        [layoutShiftKey("'", layout), 'next scene, at a bar'],
        ['{ } PgUp PgDn', 'Sound: next part'],
        [key('l'), 'Sound: reset a setting'],
        [`? /  ${keysFor('silence')}`, 'help; back, silence'],
        [`${keysFor('suspend')} ${keysFor('quit')}`, 'suspend, quit'],
      ],
    ],
    [
      'Drum pads',
      [
        [pads('zxaq'), 'kick, snare, clap, rim'],
        [pads('cv'), 'hat, open hat'],
        [pads('sdf'), 'low, mid, high tom'],
        [pads('rew'), 'crash, ride, cowbell'],
      ],
    ],
  ]
}

/**
Every key on a QWERTY keyboard.
*/
export const HELP_SECTIONS: HelpSections = helpSectionsFor('qwerty')

/**
The help's sections, with the grid recorded notes snap to now, in the
keyboard layout tBand plays with.
*/
export const helpSections = (
  quantize?: string,
  layout: Layout = currentLayout()
): HelpSections =>
  helpSectionsFor(layout).map(([title, rows]) => [
    title,
    rows.map(([keys, label]) => [
      keys,
      label === GRID_ENTRY ? gridEntry(quantize) : label,
    ]),
  ])

/**
The note under the keys while playing in time with other apps.
*/
export const SYNC_NOTE =
  'Synced: play starts on the next bar, and tempo changes reach every app.'

/**
The note under the keys while a MIDI keyboard is plugged in.
*/
export const midiNote = (devices: readonly string[]): string =>
  `MIDI: ${devices.join(', ')}. Keys play this track; pads, the drums; buttons, the loop.`

export type HelpProps = {
  readonly width: number
  readonly height: number
  /**
  How key releases are read, as `KeyTracker.mode`.
  */
  readonly mode: InputMode
  /**
  Playing in time with other apps (`--sync`).
  */
  readonly synced?: boolean
  /**
  The MIDI devices that play tBand, by name.
  */
  readonly midi?: readonly string[]
  /**
  The grid recorded notes snap to now.
  */
  readonly quantize?: string
  /**
  Problems still standing, such as from start-up, so they can be found
  again after Esc hid them.
  */
  readonly problems?: readonly string[]
}

/**
The help at this size, from tSoundKit's `appHelp`: its pages, what to give
`HelpScreen` on a page, and the footer while it is open.
*/
export const helpOf = ({
  width,
  height,
  mode,
  synced,
  midi = [],
  quantize,
  problems,
}: HelpProps): AppHelp =>
  appHelp({
    sections: helpSections(quantize),
    width,
    height,
    problems,
    notes: [
      ...(synced ? [SYNC_NOTE] : []),
      ...(midi.length > 0 ? [midiNote(midi)] : []),
    ],
    keyRelease: mode,
    keyColor: ink('cyan'),
    keys: BAND_KEYS,
  })

/**
How many pages the help takes at this size.
*/
export const helpPages = (props: HelpProps): number => helpOf(props).pages

/**
The footer while the help is open: the keys that turn its pages, when it
has more than one, and the keys that close it.
*/
export const helpFooter = (props: HelpProps, width: number): string =>
  helpOf(props).footer(width)

/**
Every key, in as many columns as fit, on as many pages as the height needs.
The controls turn its pages (↑ ↓ Page Up Page Down, when it has more than
one) and keep every other key but the ones that close it from acting
behind it. It opens on the first page each time.
*/
export default function Help(props: HelpProps & { readonly page?: number }) {
  return <HelpScreen {...helpOf(props).screen(props.page ?? 0)} />
}
