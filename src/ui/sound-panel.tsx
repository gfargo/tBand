import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { type PadId, PADS } from '../drums/pads.js'
import { parametersFor } from './parameters.js'
import { bar, TRACK_COLOR } from './theme.js'

export type SoundPanelProps = {
  readonly band: Band
  readonly selected: number
  readonly pad: PadId
  readonly height: number
  readonly width: number
}

/**
Every setting of the selected track's sound: oscillators, filter,
envelopes, modulation and effects, one per line.
*/
export default function SoundPanel({
  band,
  selected,
  pad,
  height,
  width,
}: SoundPanelProps) {
  const { sound } = band.trackState
  const parameters = parametersFor(sound, pad)
  const color = TRACK_COLOR[sound.kind]
  const visible = Math.max(3, height - 1)
  const start = Math.max(
    0,
    Math.min(parameters.length - visible, selected - Math.floor(visible / 2))
  )
  const shown = parameters.slice(start, start + visible)
  const barWidth = width >= 72 ? 12 : 6
  const padName = PADS.find((each) => each.id === pad)?.name ?? pad
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color={color}>
          {band.trackLabel(band.track)}
        </Text>
        <Text> {band.soundName()}</Text>
        <Text dimColor>
          {sound.kind === 'drums'
            ? `  pad: ${padName} (play a pad to pick it)`
            : ''}
          {'  '}
          {selected + 1}/{parameters.length}
        </Text>
      </Text>
      {shown.map((parameter, offset) => {
        const index = start + offset
        const previous = parameters[index - 1]
        const firstOfGroup =
          index === start || previous?.group !== parameter.group
        const isSelected = index === selected
        const amount = parameter.amount?.(sound)
        return (
          <Text key={parameter.id} wrap="truncate-end">
            <Text dimColor>
              {(firstOfGroup ? parameter.group : '').padEnd(11)}
            </Text>
            <Text inverse={isSelected} bold={isSelected}>
              {isSelected ? '▶ ' : '  '}
              {parameter.label.padEnd(14)}
            </Text>
            <Text> </Text>
            <Text color={color}>
              {amount === undefined
                ? ' '.repeat(barWidth)
                : bar(amount, barWidth)}
            </Text>
            <Text> {parameter.format(sound)}</Text>
          </Text>
        )
      })}
    </Box>
  )
}
