import path from 'node:path'
import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import {
  characters,
  filterSongs,
  savedAgo,
  type SongMatch,
} from '../song/browser.js'
import type { SongBrowser } from './controls.js'
import { listWindow, moreText } from './list-window.js'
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

  const { start, end, above, below } = listWindow(
    SONG_ITEMS.length,
    selected,
    Math.max(3, height - 1)
  )
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Song <Text dimColor>{band.song.name}</Text>
      </Text>
      {above > 0 ? <Text dimColor>{moreText('up', above)}</Text> : null}
      {SONG_ITEMS.slice(start, end).map((item, offset) => {
        const index = start + offset
        const isSelected = index === selected
        const value = item.value(band)
        return (
          <Text key={item.label} wrap="truncate-end">
            <Text inverse={isSelected} bold={isSelected}>
              {` ${item.label.padEnd(12)}`}
            </Text>
            <Text> {value}</Text>
            {isSelected &&
            (item.action !== undefined || item.opens !== undefined) ? (
              <Text dimColor> Enter</Text>
            ) : null}
          </Text>
        )
      })}
      {below > 0 ? <Text dimColor>{moreText('down', below)}</Text> : null}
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
Characters two cells wide, by their first code point: Chinese, Japanese and
Korean letters, and full-width forms.
*/
const WIDE =
  /^[\u{1100}-\u{115F}\u{2E80}-\u{303E}\u{3041}-\u{33FF}\u{3400}-\u{4DBF}\u{4E00}-\u{9FFF}\u{A000}-\u{A4CF}\u{AC00}-\u{D7A3}\u{F900}-\u{FAFF}\u{FE30}-\u{FE4F}\u{FF00}-\u{FF60}\u{FFE0}-\u{FFE6}\u{20000}-\u{3FFFD}]/v

/**
How many cells a character takes on screen: 2 for an emoji or a wide
character, such as one in Chinese, Japanese or Korean, otherwise 1.
*/
export const cellWidth = (char: string): number =>
  /[\p{Emoji_Presentation}\u{FE0F}]/v.test(char) || WIDE.test(char) ? 2 : 1

/**
A song's name cut to `room` cells, as runs of matched and unmatched
characters, and the spaces that pad it to `room`.
*/
export const nameRuns = (
  match: SongMatch,
  room: number
): { runs: Array<{ text: string; matched: boolean }>; padding: number } => {
  const chars = characters(match.entry.name)
  const widths = chars.map((char) => cellWidth(char))
  const total = widths.reduce((sum, width) => sum + width, 0)
  const shown: string[] = []
  let used = 0
  if (total <= room) {
    shown.push(...chars)
    used = total
  } else {
    // Leave a cell for the ellipsis.
    for (const [index, char] of chars.entries()) {
      if (used + widths[index]! > room - 1) {
        break
      }

      shown.push(char)
      used += widths[index]!
    }
  }

  const marked = new Set(match.positions)
  const runs: Array<{ text: string; matched: boolean }> = []
  const add = (text: string, matched: boolean) => {
    const last = runs.at(-1)
    if (last?.matched === matched) {
      last.text += text
    } else {
      runs.push({ text, matched })
    }
  }

  for (const [index, char] of shown.entries()) {
    add(char, marked.has(index))
  }

  if (total > room) {
    add('…', false)
    used += 1
  }

  return { runs, padding: Math.max(0, room - used) }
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
  const { runs, padding } = nameRuns(match, room)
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
      {' '.repeat(padding)}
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
  const selected = Math.min(browser.selected, matches.length - 1)
  const { start, end, above, below } = listWindow(
    matches.length,
    selected,
    Math.max(1, height - 1)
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

  // Room for the name: the line less its padding and the details.
  const room = Math.max(8, Math.min(32, width - 1 - 1 - 21))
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
        <>
          {above > 0 ? <Text dimColor>{moreText('up', above)}</Text> : null}
          {matches.slice(start, end).map((match, offset) => {
            const isSelected = start + offset === selected
            return (
              <Text key={match.entry.file} wrap="truncate-end">
                <Text inverse={isSelected} bold={isSelected}>
                  {' '}
                  <MatchedName match={match} room={room} />
                </Text>
                <Text dimColor={!isSelected}> {details(match)}</Text>
              </Text>
            )
          })}
          {below > 0 ? <Text dimColor>{moreText('down', below)}</Text> : null}
        </>
      )}
    </Box>
  )
}
