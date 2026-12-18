import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { TRACK_KINDS } from '../engine/patch.js'
import { BAR_TICKS, sceneAt, type Scene } from '../song/song.js'
import type { SceneRow } from './controls.js'
import { listWindow, moreText } from './list-window.js'
import { ink, TRACK_COLOR } from './theme.js'

export type ScenesPanelProps = {
  readonly band: Band
  readonly rows: readonly SceneRow[]
  readonly selected: number
  readonly height: number
}

/**
A scene's length: `4 bars`, or `no loop` before one is recorded.
*/
export const sceneLength = (scene: Pick<Scene, 'loopTicks'>): string => {
  const bars = scene.loopTicks / BAR_TICKS
  return bars > 0 ? `${bars} bar${bars === 1 ? '' : 's'}` : 'no loop'
}

/**
How many layers each track has in a scene, as `D3 B1 C· L2`.
*/
export const sceneTracks = (scene: Scene): string[] =>
  TRACK_KINDS.map((kind, index) => {
    const count = scene.layers[index]?.length ?? 0
    return `${kind[0]!.toUpperCase()}${count > 0 ? count : '·'}`
  })

/**
The song's scenes: which plays, which is next, how long each is and what's
recorded in it, then rows to add a scene or copy the one playing.
*/
export default function ScenesPanel({
  band,
  rows,
  selected,
  height,
}: ScenesPanelProps) {
  const { song, looper } = band
  const count = song.scenes.length
  const next = looper.nextScene
  const summary = `${count} scene${count === 1 ? '' : 's'}, ${looper.running ? `scene ${song.scene + 1} playing` : `on scene ${song.scene + 1}`}${next === undefined ? '' : `, scene ${next + 1} next`}`
  const { start, end, above, below } = listWindow(
    rows.length,
    selected,
    Math.max(1, height - 1)
  )
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Scenes <Text dimColor>{summary}</Text>
      </Text>
      {above > 0 ? <Text dimColor>{moreText('up', above)}</Text> : null}
      {rows.slice(start, end).map((row, offset) => {
        const index = start + offset
        const isSelected = index === selected
        const marker = ' '
        if (row.kind !== 'scene') {
          return (
            <Text key={row.kind} wrap="truncate-end">
              <Text inverse={isSelected} bold={isSelected}>
                {marker}
                {row.kind === 'new'
                  ? '  + new scene'
                  : `  + copy of scene ${song.scene + 1}`}
              </Text>
              {isSelected ? <Text dimColor> Enter</Text> : null}
            </Text>
          )
        }

        const scene = sceneAt(song, row.index)!
        const playing = row.index === song.scene
        const state = playing
          ? looper.running
            ? 'playing'
            : 'current'
          : row.index === next
            ? 'next'
            : ''
        return (
          <Text key={`scene-${row.index}`} wrap="truncate-end">
            <Text inverse={isSelected} bold={isSelected}>
              {marker}
              {String(row.index + 1).padStart(3)}
            </Text>
            <Text
              color={
                state === 'playing' || state === 'current'
                  ? ink('green')
                  : state === 'next'
                    ? ink('yellow')
                    : undefined
              }
              bold={state !== ''}
            >
              {'  '}
              {state.padEnd(7)}
            </Text>
            <Text dimColor={scene.loopTicks === 0}>
              {'  '}
              {sceneLength(scene).padEnd(8)}
            </Text>
            {sceneTracks(scene).map((text, track) => (
              <Text
                key={track}
                color={
                  text.endsWith('·')
                    ? undefined
                    : TRACK_COLOR[TRACK_KINDS[track]!]
                }
                dimColor={text.endsWith('·')}
              >
                {'  '}
                {text}
              </Text>
            ))}
          </Text>
        )
      })}
      {below > 0 ? <Text dimColor>{moreText('down', below)}</Text> : null}
    </Box>
  )
}
