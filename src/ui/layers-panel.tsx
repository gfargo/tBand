import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { listWindow, moreText } from './list-window.js'
import { ink, TRACK_COLOR } from './theme.js'
import { laneCells, laneCellsFor } from './tracks.js'

export type LayersPanelProps = {
  readonly band: Band
  readonly selected: number
  readonly height: number
  readonly width: number
}

/**
How a layer's size reads: notes on a melodic track, hits on drums.
*/
export const layerSize = (count: number, drums: boolean): string => {
  const noun = drums ? 'hit' : 'note'
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/**
The current track's layers, oldest first: whether each plays, how much is
in it and where its notes fall in the loop.
*/
export default function LayersPanel({
  band,
  selected,
  height,
  width,
}: LayersPanelProps) {
  const { song, looper } = band
  const track = band.trackState
  const { kind } = track.sound
  const drums = kind === 'drums'
  const { layers } = track
  const muted = layers.filter((layer) => layer.muted).length
  const recording = looper.recordingNow && looper.recordTrack === band.track
  // With more than one scene, say whose layers these are.
  const label = `${band.trackLabel(band.track)}${song.scenes.length > 1 ? ` in scene ${song.scene + 1}` : ''}`
  const summary =
    layers.length === 0
      ? 'no layers'
      : `${layers.length} layer${layers.length === 1 ? '' : 's'}${muted > 0 ? `, ${muted} muted` : ''}`

  // Marker, number, state and size, then a lane of the loop.
  // The size column is as wide as its longest, so the lane gets the rest.
  const sizeWidth = Math.max(
    0,
    ...layers.map((layer) => layerSize(layer.events.length, drums).length)
  )
  const prefix = 1 + 3 + 2 + 5 + 2 + sizeWidth + 1
  // Whole cells to a bar, as on the tracks' lanes.
  const cells = laneCellsFor(
    song.loopTicks / 384,
    Math.max(0, Math.min(32, width - prefix))
  )
  const { start, end, above, below } = listWindow(
    layers.length,
    selected,
    Math.max(1, height - 1 - (recording ? 1 : 0))
  )
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Layers{' '}
        <Text dimColor>
          {label}: {summary}
        </Text>
      </Text>
      {!recording && layers.length === 0 ? (
        <Text dimColor wrap="wrap">
          Nothing recorded on this track yet. Each pass you record is a layer.
        </Text>
      ) : null}
      {above > 0 ? <Text dimColor>{moreText('up', above)}</Text> : null}
      {layers.slice(start, end).map((layer, offset) => {
        const index = start + offset
        const isSelected = index === selected
        const lane = laneCells(
          layer.events.map((event) => event.tick),
          song.loopTicks,
          cells
        )
        return (
          <Text key={index} wrap="truncate-end">
            <Text inverse={isSelected} bold={isSelected}>
              {` ${String(index + 1).padStart(3)}`}
            </Text>
            <Text>{'  '}</Text>
            <Text
              color={ink(layer.muted ? 'red' : 'green')}
              bold={Boolean(layer.muted)}
            >
              {(layer.muted ? 'muted' : 'on').padEnd(5)}
            </Text>
            <Text dimColor={layer.muted}>
              {'  '}
              {layerSize(layer.events.length, drums).padEnd(sizeWidth)}{' '}
            </Text>
            <Text
              color={layer.muted ? undefined : TRACK_COLOR[kind]}
              dimColor={layer.muted}
            >
              {lane.map((count) => ['·', '•', '●'][count]).join('')}
            </Text>
          </Text>
        )
      })}
      {below > 0 ? <Text dimColor>{moreText('down', below)}</Text> : null}
      {recording ? (
        <Text color={ink('red')} wrap="truncate-end">
          {'  ● '}recording: this pass becomes layer {layers.length + 1}
        </Text>
      ) : null}
    </Box>
  )
}
