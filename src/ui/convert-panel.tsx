import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { ConvertItem } from '../convert/converter.js'
import { fitText } from './fit.js'
import { ink } from './theme.js'

export type ConvertPanelProps = {
  readonly items: readonly ConvertItem[]
  readonly selected: number
  readonly status: string | undefined
  readonly busy: boolean
  /**
  The line's width, for values that would be cut short.
  */
  readonly width?: number
}

/**
A setting's value in `room` cells: whole if it fits, else without the
hint the footer already gives (← → for more), then without "press", then
without the track (the lanes show which is picked). Only a name too long
even then is cut.
*/
export const convertValue = (value: string, room: number): string => {
  const noHint = value.replace(', ← → for more)', ')')
  const noPress = noHint.replace(/^press Enter to /v, 'Enter to ')
  const noTrack = noPress.replace(/ \(onto [^\)]+\)$/v, '')
  return fitText([value, noHint, noPress, noTrack], room)
}

/**
Turn a recording into notes, chords, a drum pattern or a drum kit, or bring
in a MIDI file's notes.
*/
export default function ConvertPanel({
  items,
  selected,
  status = 'Pick a WAV or MIDI file, or the microphone, then press Enter.',
  busy,
  width = 78,
}: ConvertPanelProps) {
  // The marker, the label and the space after it.
  const room = width - 2 - 12 - 1
  return (
    <Box flexDirection="column">
      {/* The settings keep their lines; a long status is cut instead. */}
      <Box flexDirection="column" flexShrink={0}>
        <Text bold>
          Convert <Text dimColor>audio or MIDI into notes for this track</Text>
        </Text>
        {items.map((item, index) => {
          const isSelected = index === selected
          return (
            <Text key={item.label} wrap="truncate-end">
              <Text inverse={isSelected} bold={isSelected}>
                {isSelected ? '▶ ' : '  '}
                {item.label.padEnd(12)}
              </Text>
              <Text> {convertValue(item.value, room)}</Text>
            </Text>
          )
        })}
      </Box>
      <Text> </Text>
      <Text wrap="wrap" color={busy ? ink('yellow') : undefined}>
        {status}
      </Text>
    </Box>
  )
}
