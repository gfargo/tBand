import fs from 'node:fs'
import path from 'node:path'
import { BAR_TICKS, listSongs } from './song.js'

/**
A saved song as the song browser lists it.
*/
export type SongEntry = {
  file: string
  /**
  The name inside the file, or the file's name when it can't be read.
  */
  name: string
  /**
  When the file was last written, in milliseconds since 1970.
  */
  modified: number
  /**
  The loop's length in bars, 0 with no loop.
  */
  bars: number
  /**
  The file couldn't be read as a song.
  */
  broken?: boolean
}

const entryFor = (file: string): SongEntry | undefined => {
  let modified: number
  try {
    modified = fs.statSync(file).mtimeMs
  } catch {
    return undefined
  }

  const fallback = path.basename(file, '.json')
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const saved = (typeof data === 'object' && data !== null ? data : {}) as {
      app?: unknown
      name?: unknown
      loopTicks?: unknown
    }
    if (saved.app !== 'tband') {
      return { file, name: fallback, modified, bars: 0, broken: true }
    }

    return {
      file,
      name:
        typeof saved.name === 'string' && saved.name.trim() !== ''
          ? saved.name
          : fallback,
      modified,
      bars:
        typeof saved.loopTicks === 'number' && saved.loopTicks > 0
          ? Math.round(saved.loopTicks / BAR_TICKS)
          : 0,
    }
  } catch {
    return { file, name: fallback, modified, bars: 0, broken: true }
  }
}

/**
Every song in the songs folder, the most recently saved first.
*/
export const savedSongs = (files: readonly string[] = listSongs()) =>
  files
    .map((file) => entryFor(file))
    .filter((entry) => entry !== undefined)
    .toSorted((a, b) =>
      a.modified === b.modified
        ? a.name.localeCompare(b.name)
        : b.modified - a.modified
    )

/**
A song the filter matches, with the characters of its name that matched,
counted as `characters` counts them.
*/
export type SongMatch = {
  entry: SongEntry
  positions: number[]
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
The characters of a name as they show on screen, in the composed form a
keyboard types: an accent stays with its letter and an emoji stays whole.
Match positions count these.
*/
export const characters = (text: string): string[] =>
  Array.from(segmenter.segment(text.normalize('NFC')), ({ segment }) => segment)

/**
Where `term` falls in `name`: as one run of characters if it can, otherwise
letter by letter in order, as fzf matches. Undefined when it doesn't.
*/
const findTerm = (
  name: readonly string[],
  term: readonly string[]
): { positions: number[]; together: boolean } | undefined => {
  for (let at = 0; at + term.length <= name.length; at++) {
    if (term.every((char, offset) => name[at + offset] === char)) {
      return {
        positions: term.map((_, offset) => at + offset),
        together: true,
      }
    }
  }

  const positions: number[] = []
  let from = 0
  for (const char of term) {
    const found = name.indexOf(char, from)
    if (found === -1) {
      return undefined
    }

    positions.push(found)
    from = found + 1
  }

  return { positions, together: false }
}

/**
A name or a term as lower-case characters, so case doesn't matter.
*/
const lowered = (text: string): string[] =>
  characters(text).map((char) => char.toLowerCase())

/**
The songs whose names hold every word of the filter, fzf style: case
doesn't matter and a word's letters may have others between them. Names
that hold each word as it was typed come first; otherwise the order stays
newest first.
*/
export const filterSongs = (
  entries: readonly SongEntry[],
  filter: string
): SongMatch[] => {
  const terms = filter
    .split(/\s+/v)
    .filter(Boolean)
    .map((term) => lowered(term))
  const matches: Array<SongMatch & { together: boolean }> = []
  for (const entry of entries) {
    const found = matchName(lowered(entry.name), terms)
    if (found !== undefined) {
      matches.push({ entry, ...found })
    }
  }

  return matches
    .toSorted((a, b) => Number(b.together) - Number(a.together))
    .map(({ entry, positions }) => ({ entry, positions }))
}

/**
Where every term falls in `name`, or undefined when one doesn't.
*/
const matchName = (
  name: readonly string[],
  terms: ReadonlyArray<readonly string[]>
): { positions: number[]; together: boolean } | undefined => {
  const positions = new Set<number>()
  let together = true
  for (const term of terms) {
    const found = findTerm(name, term)
    if (found === undefined) {
      return undefined
    }

    together &&= found.together
    for (const position of found.positions) {
      positions.add(position)
    }
  }

  return { positions: [...positions].toSorted((a, b) => a - b), together }
}

/**
When a song was saved, short: "just now", "5 min ago", "3 h ago",
"yesterday", "4 d ago", then the date.
*/
export const savedAgo = (modified: number, now = Date.now()): string => {
  const minutes = Math.floor((now - modified) / 60_000)
  if (minutes < 1) {
    return 'just now'
  }

  if (minutes < 60) {
    return `${minutes} min ago`
  }

  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours} h ago`
  }

  const days = Math.floor(hours / 24)
  if (days === 1) {
    return 'yesterday'
  }

  if (days < 7) {
    return `${days} d ago`
  }

  const date = new Date(modified)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
