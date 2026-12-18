import React, { useState } from 'react'
import { type Key, useInput } from 'ink'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import {
  HelpScreen,
  helpPageStep,
  layoutHelp,
  KEY_RELEASE_TEXT,
  type HelpPageKeys,
} from '@gfargo/tsoundkit/ink'
import {
  currentLayout,
  keyAt,
  LAYOUT_ROWS,
  type Layout,
} from '../band/layout.js'
import { keysFor, layoutKey } from './keys.js'
import { ink } from './theme.js'

/**
The help line for 8, the grid new notes snap to, and *, which snaps the
notes already on the track to it. The help screen adds the grid it's on now.
It stays short enough to keep the help on one page at 80 by 24.
*/
const GRID_ENTRY = 'grid (new notes), snap'

const gridEntry = (quantize: string | undefined): string =>
  quantize === undefined ? GRID_ENTRY : `grid ${quantize} (new notes), snap`

type HelpSections = ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
>

/**
Every key, in four groups, for a keyboard layout. The keys tBand shares with
the other apps (tPiano, tDrums, tBass, tSampler and tSynth) are written from
the shared key map, so the help always names the keys that work; the play
keys, the pads and tBand's own keys are the layout's. Letter keys are
written as capitals, as the shared key map writes them.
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
        [rows, 'play (Shift: accent)'],
        ['1–4', 'pick a track'],
        [`${key(',')} ${key('.')}  [ ]`, 'kit or set (heard), octave'],
        ['← →', 'tone (⇧ bigger steps)'],
        ['↑ ↓', 'echo, reverb (⇧ bigger)'],
        ['6  7', 'mute / solo'],
        ['/', 'next scene, at a bar line'],
        ['`', 'piano roll: below, beside, off'],
      ],
    ],
    [
      'Loop',
      [
        [keysFor('record'), 'record / close / overdub'],
        [keysFor('playStop'), 'play / stop'],
        [
          `${keysFor('takeBackNote')}  ${keysFor('bringBack')}`,
          'take back a note / bring back (Delete: layer)',
        ],
        [`${keysFor('clear')}  |`, 'clear track / all (×2)'],
        [
          `${keysFor('tempoDown', 'tempoUp')}  ${keysFor('tapTempo')}`,
          'tempo (Shift: ±5), tap it',
        ],
        [`${keysFor('click')}  9`, 'click, scale'],
        [`${keysFor('quantize')}  ${keysFor('snapLoop')}`, GRID_ENTRY],
      ],
    ],
    [
      'Screens',
      [
        ['Tab', 'next screen (⇧Tab back)'],
        [key('o'), 'Sound: shape the sound'],
        [key('k'), 'Song: name, open, export'],
        [key('i'), 'Convert: audio, MIDI'],
        [key(';'), 'Layers: mute, delete'],
        [key("'"), 'Scenes: add, copy, switch'],
        [`${key('p')}  { }  ${key('l')}`, 'Sound: pad, section, reset'],
        [keysFor('silence'), 'back, or silence'],
        [keysFor('help'), 'this help'],
        [keysFor('suspend'), 'suspend (fg comes back)'],
        [keysFor('quit'), 'quit (it saves as you go)'],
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
  The grid recorded notes snap to now.
  */
  readonly quantize?: string
}

const notesFor = (synced: boolean | undefined, mode: InputMode): string[] => [
  ...(synced ? [SYNC_NOTE] : []),
  KEY_RELEASE_TEXT[mode],
]

/**
How many pages the help takes at this size.
*/
export const helpPages = ({
  width,
  height,
  mode,
  synced,
  quantize,
}: HelpProps): number =>
  layoutHelp(helpSections(quantize), {
    width,
    height,
    notes: notesFor(synced, mode),
  }).pages.length

/**
Which way a key turns the help's pages: Page Up back, Page Down on. ↑ ↓
are left to echo and reverb, which still work while the help is open.
*/
export const helpPageKey = (key: Key): -1 | 0 | 1 =>
  (key.pageUp || key.pageDown) && !key.ctrl && !key.meta ? helpPageStep(key) : 0

/**
The keys the help's page line names, back then on: the ones that turn its
pages, not the ↑ ↓ it would name by default, which shape the sound here.
*/
export const HELP_PAGE_KEYS: HelpPageKeys = ['PgUp', 'PgDn']

/**
The footer while the help is open.
*/
export const helpFooter = (props: HelpProps): string =>
  helpPages(props) > 1
    ? '? or Esc closes help  PgUp PgDn turn pages'
    : '? or Esc closes help'

/**
Every key, in as many columns as fit, on as many pages as the height needs.
↑ ↓ still shape the sound while the help is open, so it turns its pages on
Page Up and Page Down only, and opens on the first page each time.
*/
export default function Help(props: HelpProps) {
  const { width, height, mode, synced, quantize } = props
  const pages = helpPages(props)
  const [page, setPage] = useState(0)
  useInput(
    (_input, key) => {
      const step = helpPageKey(key)
      if (step !== 0) {
        // The window may have grown since, leaving fewer pages.
        setPage((previous) =>
          Math.max(0, Math.min(pages - 1, Math.min(previous, pages - 1) + step))
        )
      }
    },
    { isActive: pages > 1 }
  )
  return (
    <HelpScreen
      sections={helpSections(quantize)}
      width={width}
      height={height}
      notes={synced ? [SYNC_NOTE] : []}
      keyRelease={mode}
      keyColor={ink('cyan')}
      page={Math.min(page, pages - 1)}
      pageKeys={HELP_PAGE_KEYS}
    />
  )
}
