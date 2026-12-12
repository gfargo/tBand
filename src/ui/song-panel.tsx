import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { SONG_ITEMS } from './song-items.js'

export type SongPanelProps = {
  readonly band: Band
  readonly selected: number
  readonly height: number
}

/**
Song settings and file actions: key, scale, tempo, save, open, export.
*/
export default function SongPanel({ band, selected, height }: SongPanelProps) {
  const visible = Math.max(3, height - 1)
  const start = Math.max(
    0,
    Math.min(SONG_ITEMS.length - visible, selected - Math.floor(visible / 2))
  )
  return (
    <Box flexDirection="column">
      <Text bold>
        Song <Text dimColor>{band.song.name}</Text>
      </Text>
      {SONG_ITEMS.slice(start, start + visible).map((item, offset) => {
        const index = start + offset
        const isSelected = index === selected
        const value = item.value(band)
        return (
          <Text key={item.label} wrap="truncate-end">
            <Text inverse={isSelected} bold={isSelected}>
              {isSelected ? '▶ ' : '  '}
              {item.label.padEnd(12)}
            </Text>
            <Text> {value}</Text>
            {isSelected && item.action ? <Text dimColor> Enter</Text> : null}
          </Text>
        )
      })}
    </Box>
  )
}
