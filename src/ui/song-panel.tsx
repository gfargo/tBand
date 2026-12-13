import path from 'node:path'
import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { filterSongs, savedAgo, type SongMatch } from '../song/browser.js'
import type { SongBrowser } from './controls.js'
import { SONG_ITEMS } from './song-items.js'

export type SongPanelProps = {
  readonly band: Band
  readonly selected: number
  readonly height: number
  readonly width?: number
  /**
  The list of saved songs, when it's open.
  */
  readonly browser?: SongBrowser
  /**
  The new name being typed, when renaming.
  */
  readonly naming?: string
  /**
  The time "5 min ago" counts from, for tests.
  */
  readonly now?: number
}

/**
Song settings and file actions: key, scale, tempo, name, save, open,
export. Enter on Open song lists the saved songs, and on Name lets you type
a new one.
*/
export default function SongPanel({
  band,
  selected,
  height,
  width = 78,
  browser,
  naming,
  now,
}: SongPanelProps) {
  if (browser !== undefined) {
    return (
      <SongList
        band={band}
        browser={browser}
        height={height}
        width={width}
        now={now}
      />
    )
  }

  if (naming !== undefined) {
    return <NameLine band={band} naming={naming} />
  }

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
            {isSelected &&
            (item.action !== undefined || item.opens !== undefined) ? (
              <Text dimColor> Enter</Text>
            ) : null}
          </Text>
        )
      })}
    </Box>
  )
}

/**
A text cursor: a block in reverse video, which shows without colors too.
*/
function Cursor() {
  return <Text inverse> </Text>
}

function NameLine({
  band,
  naming,
}: {
  readonly band: Band
  readonly naming: string
}) {
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Rename <Text dimColor>{band.song.name}</Text>
      </Text>
      <Text wrap="truncate-start">
        <Text dimColor>Name </Text>
        {naming}
        <Cursor />
      </Text>
      <Text dimColor wrap="truncate-end">
        It saves under the new name from now on.
      </Text>
    </Box>
  )
}

/**
A song's name, cut to `room` and padded to it, with the letters the filter
matched in bold and underlined.
*/
function MatchedName({
  match,
  room,
}: {
  readonly match: SongMatch
  readonly room: number
}) {
  const chars = [...match.entry.name]
  const cut = chars.length > room
  const shown = cut ? [...chars.slice(0, Math.max(1, room - 1)), '…'] : chars
  const marked = new Set(match.positions)
  // Runs of matched and unmatched letters, so each run is one Text.
  const runs: Array<{ text: string; matched: boolean }> = []
  for (const [index, char] of shown.entries()) {
    const matched = marked.has(index) && !(cut && index === shown.length - 1)
    const last = runs.at(-1)
    if (last?.matched === matched) {
      last.text += char
    } else {
      runs.push({ text: char, matched })
    }
  }

  return (
    <>
      {runs.map((run, index) => (
        <Text
          // The runs never move, so their place is their key.
          key={index}
          bold={run.matched}
          underline={run.matched}
        >
          {run.text}
        </Text>
      ))}
      {' '.repeat(Math.max(0, room - shown.length))}
    </>
  )
}

function SongList({
  band,
  browser,
  height,
  width,
  now,
}: {
  readonly band: Band
  readonly browser: SongBrowser
  readonly height: number
  readonly width: number
  readonly now?: number
}) {
  const matches = filterSongs(browser.songs, browser.filter)
  const open = path.resolve(band.songPath())
  const visible = Math.max(1, height - 1)
  const selected = Math.min(browser.selected, matches.length - 1)
  const start = Math.max(
    0,
    Math.min(matches.length - visible, selected - Math.floor(visible / 2))
  )
  const details = ({ entry }: SongMatch) => {
    const bars =
      entry.bars === 0
        ? 'no loop'
        : `${entry.bars} bar${entry.bars === 1 ? '' : 's'}`
    const when =
      path.resolve(entry.file) === open
        ? 'open now'
        : entry.broken
          ? "can't read"
          : savedAgo(entry.modified, now)
    return `${bars.padStart(7)}  ${when}`
  }

  // Room for the name: the line less the marker and the details.
  const room = Math.max(8, Math.min(32, width - 2 - 1 - 21))
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold>Open </Text>
        <Text dimColor>› </Text>
        {browser.filter}
        <Cursor />
        <Text dimColor>
          {'  '}
          {matches.length}/{browser.songs.length}
        </Text>
      </Text>
      {matches.length === 0 ? (
        <Text dimColor wrap="truncate-end">
          No saved song matches. Backspace widens the search.
        </Text>
      ) : (
        matches.slice(start, start + visible).map((match, offset) => {
          const isSelected = start + offset === selected
          return (
            <Text key={match.entry.file} wrap="truncate-end">
              <Text inverse={isSelected} bold={isSelected}>
                {isSelected ? '▶ ' : '  '}
                <MatchedName match={match} room={room} />
              </Text>
              <Text dimColor={!isSelected}> {details(match)}</Text>
            </Text>
          )
        })
      )}
    </Box>
  )
}
