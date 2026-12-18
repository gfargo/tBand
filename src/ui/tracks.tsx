import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { fitCells, truncateCells } from '@gfargo/tsoundkit/text'
import type { Band } from '../band/band.js'
import { heardEvents, type TrackState } from '../song/song.js'
import { block, ink, TRACK_BRIGHT, TRACK_COLOR } from './theme.js'

export type TracksProps = {
  readonly band: Band
  readonly position: number
  readonly laneWidth: number
  readonly narrow: boolean
}

/**
Which lane cells hold a note: 0 none, 1 one, 2 several.
*/
export const laneCells = (
  ticks: readonly number[],
  loop: number,
  cells: number
): number[] => {
  const counts = Array.from({ length: cells }, () => 0)
  if (loop <= 0) {
    return counts
  }

  for (const tick of ticks) {
    const cell = Math.min(cells - 1, Math.floor((tick / loop) * cells))
    counts[cell] = Math.min(2, counts[cell]! + 1)
  }

  return counts
}

/**
Cells across the track lanes: a whole number per bar (16, 8, 4 or 2), as
many as fit.
*/
export const laneCellsFor = (bars: number, space: number): number => {
  const count = Math.max(1, bars)
  for (const perBar of [32, 16, 8, 4, 2]) {
    if (count * perBar <= space) {
      return count * perBar
    }
  }

  return Math.max(8, Math.min(space, count))
}

/**
A track's kit in its 12 cells: cut to fit, by the cells it takes (a wide
character takes two), keeping the * of an edited sound.
*/
export const kitName = (
  band: Pick<Band, 'soundName' | 'isEdited'>,
  index: number
): string => {
  const name = band.soundName(index)
  return band.isEdited(index)
    ? `${truncateCells(name.slice(0, -1), 11)}*`
    : truncateCells(name, 12)
}

/**
How many layers a track has, and how many of them play when some are
muted: `4 layers`, `3/4 layers`. Nothing for one layer playing, the
usual case.
*/
export const layerCount = (track: Pick<TrackState, 'layers'>): string => {
  const { length } = track.layers
  const heard = track.layers.filter((layer) => !layer.muted).length
  if (length === 0 || (length === 1 && heard === 1)) {
    return ''
  }

  return `${heard === length ? '' : `${heard}/`}${length} layer${length === 1 ? '' : 's'}`
}

/**
The four tracks: name, kit, a timeline of the loop with its notes, a meter
and mute / solo.
*/
export default function Tracks({
  band,
  position,
  laneWidth,
  narrow,
}: TracksProps) {
  const { song, looper } = band
  const loop = song.loopTicks
  const playCell =
    looper.running && loop > 0 ? Math.floor(position * laneWidth) : -1
  const beatsPerCell = loop > 0 ? loop / 96 / laneWidth : 1
  return (
    <Box flexDirection="column">
      {song.tracks.map((track, index) => {
        const { kind } = track.sound
        const selected = index === band.track
        const channel = band.engine.tracks[index]!
        const cells = laneCells(
          heardEvents(track).map((event) => event.tick),
          loop,
          laneWidth
        )
        const recordingHere = looper.recordingNow && selected
        return (
          <Box key={index}>
            <Text inverse={selected} bold={selected} color={TRACK_COLOR[kind]}>
              {` ${index + 1} ${band.trackLabel(index).padEnd(6)} `}
            </Text>
            <Text> </Text>
            {narrow ? null : (
              <Text bold={selected} dimColor={!selected} wrap="truncate-end">
                {`${fitCells(kitName(band, index), 12)} `}
              </Text>
            )}
            <Text>
              {cells.map((count, cell) => {
                const beat = Math.floor(cell * beatsPerCell)
                const onBeat =
                  cell === 0 || Math.floor((cell - 1) * beatsPerCell) !== beat
                const isBar = onBeat && beat % 4 === 0
                let glyph = isBar ? '┊' : '·'
                if (count === 1) {
                  glyph = '•'
                } else if (count > 1) {
                  glyph = '●'
                }

                const here = cell === playCell
                return (
                  <Text
                    key={cell}
                    inverse={here}
                    color={count > 0 ? TRACK_COLOR[kind] : undefined}
                    dimColor={count === 0 && !here}
                  >
                    {glyph}
                  </Text>
                )
              })}
            </Text>
            <Text color={TRACK_BRIGHT[kind]}>
              {' '}
              {block(Math.sqrt(channel.meter))}
            </Text>
            <Text>
              {' '}
              <Text bold color={ink('red')}>
                {track.muted ? 'M' : ' '}
              </Text>
              <Text bold color={ink('green')}>
                {track.soloed ? 'S' : ' '}
              </Text>
            </Text>
            {narrow ? null : <Text dimColor> {layerCount(track)}</Text>}
            {recordingHere ? <Text color={ink('red')}> ●</Text> : null}
          </Box>
        )
      })}
    </Box>
  )
}
