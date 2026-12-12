import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'

export const HELP_SECTIONS: ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> = [
  [
    'Play',
    [
      ['Z–M A–J Q–U', 'play (Shift: accent)'],
      ['1–4  Tab', 'pick a track (⇧Tab back)'],
      [', .', 'change the kit'],
      ['[ ]', 'octave down / up'],
      ['← →', 'tone (⇧ bigger steps)'],
      ['↑ ↓', 'echo, reverb (⇧ bigger)'],
      ['6  7', 'mute / solo'],
    ],
  ],
  [
    'Loop',
    [
      ['Enter', 'record / close / overdub'],
      ['Space', 'play / stop'],
      ['Backspace', 'take back the last note (Delete: layer)'],
      ['\\  |', 'clear track / all (×2)'],
      ['- =', 'tempo (Shift: ±5)'],
      ['0', 'tap the tempo'],
      ['5  8  9', 'click, quantize, scale'],
    ],
  ],
  [
    'Screens',
    [
      ['o', 'Sound: shape the sound'],
      ['k', 'Song: save, open, export'],
      ['i', 'Convert: audio to notes'],
      ['p', 'hear the pad (Sound)'],
      ['{ }  l', 'section, reset (Sound)'],
      ['Esc', 'back, or silence'],
      ['?', 'this help'],
      ['Ctrl+Z', 'suspend (fg comes back)'],
      ['Ctrl+C', 'quit (it saves as you go)'],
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
}

/**
Every key, in four groups.
*/
export default function Help({ width, modeText, synced }: HelpProps) {
  const column =
    width >= 114
      ? Math.floor(width / 3)
      : Math.min(44, Math.max(37, Math.floor(width / 2) - 1))
  return (
    <Box flexDirection="column">
      <Box flexWrap="wrap" width={width}>
        {HELP_SECTIONS.map(([title, keys]) => (
          <Box
            key={title}
            flexDirection="column"
            width={column}
            marginBottom={1}
          >
            <Text bold>{title}</Text>
            {keys.map(([key, what]) => (
              <Text key={key} wrap="truncate-end">
                <Text color="cyan">{key.padEnd(12)}</Text>
                <Text> {what}</Text>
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
