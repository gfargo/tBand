import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { keysFor } from './keys.js'

/**
The help line for the click, grid and scale keys. The help screen adds the
grid recorded notes snap to now.
*/
const GRID_ENTRY = 'click, grid, scale'

const gridEntry = (quantize: string | undefined): string =>
  quantize === undefined ? GRID_ENTRY : `click, grid ${quantize}, scale`

/**
Every key, in four groups. The keys tBand shares with tPiano and tDrums are
written from the shared key map, so the help always names the keys that
work.
*/
export const HELP_SECTIONS: ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> = [
  [
    'Play',
    [
      ['Z–M A–J Q–U', 'play (Shift: accent)'],
      ['1–4  Tab', 'pick a track (⇧Tab back)'],
      [', .  [ ]', 'kit, octave down / up'],
      ['← →', 'tone (⇧ bigger steps)'],
      ['↑ ↓', 'echo, reverb (⇧ bigger)'],
      ['6  7', 'mute / solo'],
      ['/', 'next scene, at a bar line'],
    ],
  ],
  [
    'Loop',
    [
      [keysFor('record'), 'record / close / overdub'],
      [keysFor('playStop'), 'play / stop'],
      [keysFor('takeBackNote'), 'take back the last note (Delete: layer)'],
      [`${keysFor('clear')}  |`, 'clear track / all (×2)'],
      [keysFor('tempoDown', 'tempoUp'), 'tempo (Shift: ±5)'],
      [keysFor('tapTempo'), 'tap the tempo'],
      [`${keysFor('click')}  ${keysFor('quantize')}  9`, GRID_ENTRY],
    ],
  ],
  [
    'Screens',
    [
      ['o', 'Sound: shape the sound'],
      ['k', 'Song: name, open, export'],
      ['i', 'Convert: audio, MIDI'],
      [';', 'Layers: mute, delete'],
      ["'", 'Scenes: add, copy, switch'],
      ['p  { }  l', 'Sound: pad, section, reset'],
      [keysFor('silence'), 'back, or silence'],
      [keysFor('help'), 'this help'],
      [keysFor('suspend'), 'suspend (fg comes back)'],
      [keysFor('quit'), 'quit (it saves as you go)'],
    ],
  ],
  [
    'Drum pads',
    [
      ['Z X A Q', 'kick, snare, clap, rim'],
      ['C V', 'hat, open hat'],
      ['S D F', 'low, mid, high tom'],
      ['R E W', 'crash, ride, cowbell'],
    ],
  ],
]

export type HelpProps = {
  readonly width: number
  readonly modeText: string
  /**
  Playing in time with other apps (`--sync`).
  */
  readonly synced?: boolean
  /**
  The grid recorded notes snap to now.
  */
  readonly quantize?: string
}

/**
Every key, in four groups.
*/
export default function Help({ width, modeText, synced, quantize }: HelpProps) {
  // Each column ends in a space, so a full line never runs into the next.
  // Too narrow for two, the one column takes what room there is.
  const column =
    width >= 114
      ? Math.floor(width / 3)
      : width >= 74
        ? Math.min(44, Math.floor(width / 2))
        : Math.min(44, width)
  return (
    <Box flexDirection="column">
      <Box flexWrap="wrap" width={width}>
        {HELP_SECTIONS.map(([title, keys]) => (
          <Box
            key={title}
            flexDirection="column"
            width={column}
            paddingRight={1}
            marginBottom={1}
          >
            <Text bold>{title}</Text>
            {keys.map(([key, what]) => (
              <Text key={key} wrap="truncate-end">
                <Text color="cyan">{key.padEnd(12)}</Text>
                <Text> {what === GRID_ENTRY ? gridEntry(quantize) : what}</Text>
              </Text>
            ))}
          </Box>
        ))}
      </Box>
      {synced ? (
        <Text dimColor wrap="truncate-end">
          Synced: play starts on the next bar, and tempo changes reach every
          app.
        </Text>
      ) : undefined}
      <Text dimColor wrap="truncate-end">
        Key releases: {modeText}
      </Text>
    </Box>
  )
}
