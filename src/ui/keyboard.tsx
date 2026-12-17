import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { Band } from '../band/band.js'
import { chordNames, keyLabels, padForKey, playRows } from '../band/layout.js'
import { keyName } from '../music/theory.js'
import { bar, ink, paper, TRACK_COLOR, TRACK_PAPER } from './theme.js'

/**
Drum names that fit a narrow key.
*/
const SHORT_PAD: Record<string, string> = {
  openHat: 'Open',
  closedHat: 'Hat',
  lowTom: 'LoTom',
  midTom: 'MdTom',
  highTom: 'HiTom',
  cowbell: 'Bell',
}

/**
Drum names for the narrowest keys, four letters at most.
*/
const TINY_PAD: Record<string, string> = {
  snare: 'Snr',
  crash: 'Crsh',
  openHat: 'Open',
  lowTom: 'LTom',
  midTom: 'MTom',
  highTom: 'HTom',
  cowbell: 'Bell',
}

export type KeyboardProps = {
  readonly band: Band
  readonly width: number
  /**
  Room for two-line keys, like pads.
  */
  readonly tall: boolean
}

const padLabel = (letter: string, room: number): string => {
  const pad = padForKey(letter)
  if (!pad) {
    return ''
  }

  return (
    [pad.name, SHORT_PAD[pad.id], TINY_PAD[pad.id]].find(
      (name) => name !== undefined && name.length <= room
    ) ??
    TINY_PAD[pad.id] ??
    pad.name
  )
}

/**
Chord numerals as short as a row of keys needs, the same way across the
row: Vsus, then Vs4, then Vs.
*/
export const fitLabels = (
  labels: readonly string[],
  room: number
): string[] => {
  const forms = [
    (label: string) => label,
    (label: string) => label.replace('sus', 's4'),
    (label: string) => label.replace('sus', 's'),
  ]
  for (const form of forms) {
    const shown = labels.map((label) => form(label))
    if (shown.every((label) => label.length <= room)) {
      return shown
    }
  }

  return labels.map((label) => forms.at(-1)!(label))
}

const fit = (text: string, width: number): string =>
  text.length > width ? text.slice(0, width) : text.padEnd(width)

/**
The play keys for the selected track, laid out like the keyboard: what each
key plays, lit while it's held.
*/
export default function Keyboard({ band, width, tall }: KeyboardProps) {
  const state = band.trackState
  const { kind } = state.sound
  const color = TRACK_COLOR[kind]
  const held = new Set(band.heldKeys())
  const musical = {
    key: band.song.key,
    scale: band.song.scale,
    octave: state.octave,
  }
  const labels = keyLabels(kind, musical)
  const cell = Math.max(6, Math.min(12, Math.floor((width - 2) / 7)))
  const names = kind === 'chords' ? chordNames(band.song.key) : undefined
  const rows = [2, 1, 0]
  const octave =
    kind === 'drums'
      ? ''
      : `  octave ${state.octave > 0 ? '+' : ''}${state.octave}`
  const scale =
    kind === 'drums' ? '' : `  ${keyName(band.song.key)} ${band.song.scale}`
  const played = band.lastPlayed[band.track]
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color={color}>
          {band.trackLabel(band.track)}
        </Text>
        <Text> {state.sound.name}</Text>
        <Text dimColor>
          {scale}
          {octave}
        </Text>
      </Text>
      <Text wrap="truncate-end">
        <Text dimColor>tone </Text>
        <Text color={color}>{bar(state.tone, 6)}</Text>
        <Text dimColor> space </Text>
        <Text color={color}>{bar(state.space, 6)}</Text>
        {played === undefined || played === '' ? null : (
          <Text>
            <Text dimColor> played </Text>
            <Text bold>{played}</Text>
          </Text>
        )}
      </Text>
      {rows.map((row) => {
        const letters = [...playRows()[row]!]
        const rowNames = names?.[row] ?? []
        // Chord names, where every one in the row fits: beside the letter on
        // tall keys, after the numeral on short ones.
        const named =
          rowNames.length > 0 &&
          rowNames.every((name, column) =>
            tall
              ? name.length <= cell - 4
              : `${labels[row]?.[column] ?? ''} ${name}`.length <= cell - 3
          )
        const room = cell - (tall ? 2 : 3)
        const numerals = fitLabels(
          letters.map((_letter, column) => labels[row]?.[column] ?? ''),
          room
        )
        const keys = letters.map((letter, column) => {
          const numeral = numerals[column]!
          const name = named ? (rowNames[column] ?? '') : ''
          const label =
            kind === 'drums'
              ? padLabel(letter, room)
              : name === '' || tall
                ? numeral
                : `${numeral} ${name}`
          return { letter, label, name, lit: held.has(letter) }
        })
        const indent = row === 2 ? 0 : row === 1 ? 1 : 2
        if (tall) {
          return (
            <Box
              key={row}
              flexDirection="column"
              marginLeft={indent}
              marginTop={row === 2 ? 0 : 1}
            >
              {[0, 1].map((line) => (
                <Box key={line}>
                  {keys.map(({ letter, label, name, lit }) => {
                    const empty = label === ''
                    const text =
                      line === 0
                        ? ` ${letter.toUpperCase()}`
                        : ` ${empty ? '' : label}`
                    const background = lit
                      ? TRACK_PAPER[kind]
                      : empty
                        ? undefined
                        : paper('gray')
                    const foreground = lit
                      ? ink('black')
                      : empty
                        ? undefined
                        : ink('white')
                    const style = {
                      backgroundColor: background,
                      color: foreground,
                      inverse: lit && noColor,
                    }
                    // The chord's name sits beside the letter, undimmed.
                    const after =
                      line === 0 && name !== '' ? ` ${name}` : undefined
                    return (
                      <Text key={letter}>
                        <Text
                          {...style}
                          bold={lit || line === 1}
                          dimColor={empty || (line === 0 && !lit)}
                        >
                          {after === undefined ? fit(text, cell - 1) : text}
                        </Text>
                        {after === undefined ? null : (
                          <Text {...style} bold={lit}>
                            {after.padEnd(cell - 1 - text.length)}
                          </Text>
                        )}
                        <Text> </Text>
                      </Text>
                    )
                  })}
                </Box>
              ))}
            </Box>
          )
        }

        return (
          <Box key={row} marginLeft={indent}>
            {keys.map(({ letter, label, lit }) => {
              const empty = label === ''
              return (
                <Text
                  key={letter}
                  inverse={lit}
                  color={lit ? color : undefined}
                  dimColor={empty}
                >
                  <Text dimColor={!lit}>{letter.toUpperCase()}</Text>{' '}
                  <Text bold={lit}>
                    {fit(empty ? '·' : label, cell - 3)}
                  </Text>{' '}
                </Text>
              )
            })}
          </Box>
        )
      })}
    </Box>
  )
}
