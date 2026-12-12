import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { ConvertItem } from '../convert/converter.js'

export type ConvertPanelProps = {
  readonly items: readonly ConvertItem[]
  readonly selected: number
  readonly status: string | undefined
  readonly busy: boolean
}

/**
Turn a recording into notes, chords, a drum pattern or a drum kit.
*/
export default function ConvertPanel({
  items,
  selected,
  status = 'Pick a WAV file or the microphone, then press Enter.',
  busy,
}: ConvertPanelProps) {
  return (
    <Box flexDirection="column">
      <Text bold>
        Convert <Text dimColor>a recording into notes for this track</Text>
      </Text>
      {items.map((item, index) => {
        const isSelected = index === selected
        return (
          <Text key={item.label} wrap="truncate-end">
            <Text inverse={isSelected} bold={isSelected}>
              {isSelected ? '▶ ' : '  '}
              {item.label.padEnd(12)}
            </Text>
            <Text> {item.value}</Text>
          </Text>
        )
      })}
      <Text> </Text>
      <Text wrap="wrap" color={busy ? 'yellow' : undefined}>
        {status}
      </Text>
    </Box>
  )
}
