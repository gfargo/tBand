import React from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import type { LooperState } from '../song/looper.js'
import { ink } from './theme.js'

/**
One part of the header: its text, how it's drawn, and how soon it goes
when the window is too narrow for all of them (higher goes first; parts
with no `drop` always stay).
*/
export type HeaderPart = {
  readonly text: string
  /**
  The start of the text drawn bold, such as the tempo's number.
  */
  readonly strong?: string
  /**
  A shorter text, taken at step `shorten` before anything with a lower
  number goes.
  */
  readonly short?: string
  readonly shorten?: number
  readonly drop?: number
  readonly bold?: boolean
  readonly dim?: boolean
  readonly color?: string
}

/**
The space between parts of the header.
*/
export const GAP = '  '

/**
How long a line of these parts is, in cells.
*/
export const lineWidth = (parts: readonly HeaderPart[]): number =>
  parts.reduce((total, part) => total + [...part.text].length, 0) +
  GAP.length * Math.max(0, parts.length - 1)

/**
The parts that fit in `width` columns: the ones that go first are left
out, whole, or take their shorter text, until the rest fit, so nothing is
cut off mid-word. Exported for tests.
*/
export const fitParts = (
  parts: readonly HeaderPart[],
  width: number
): HeaderPart[] => {
  let shown = [...parts]
  while (lineWidth(shown) > width) {
    // The next step: the highest drop or shorten still to take, the last
    // part on a tie.
    let step: { part: HeaderPart; drop: boolean; at: number } | undefined
    for (const part of shown) {
      if (part.drop !== undefined && part.drop >= (step?.at ?? 0)) {
        step = { part, drop: true, at: part.drop }
      }

      if (
        part.short !== undefined &&
        part.shorten !== undefined &&
        part.shorten >= (step?.at ?? 0)
      ) {
        step = { part, drop: false, at: part.shorten }
      }
    }

    if (step === undefined) {
      break
    }

    const { part } = step
    shown = step.drop
      ? shown.filter((each) => each !== part)
      : shown.map((each) =>
          each === part
            ? { ...each, text: each.short!, short: undefined }
            : each
        )
  }

  return shown
}

const STATE: Record<LooperState, HeaderPart> = {
  stopped: { text: '■ stopped' },
  // The loop line says what arming waits for.
  armed: { text: '◌ armed', bold: true, color: 'yellow' },
  first: { text: '● REC', bold: true, color: 'red' },
  playing: { text: '▶ playing', bold: true, color: 'green' },
  overdub: { text: '● OVERDUB', bold: true, color: 'red' },
}

export type HeaderInfo = {
  readonly state: LooperState
  /**
  What play waits for, shown in place of the state until the first downbeat
  is heard: with `--sync`, play starts on the other apps' next bar.
  */
  readonly wait?: string
  readonly tempo: number
  /**
  The key's name, such as `C minor`.
  */
  readonly songKey: string
  readonly scale: string
  readonly quantize: string
  readonly metronome: boolean
  /**
  The sound player's name, or `off`.
  */
  readonly sound: string
  /**
  Who's leading, with `--sync`: the longest of its texts that fits in the
  room given.
  */
  readonly sync?: (room: number) => string
}

/**
The header's parts, in order: the app, the looper, the tempo and the key
always; then who's leading, the scale, the grid, the click and the sound
player, which go in about the reverse order when the window is narrow. The
sync text is the longest that fits beside the parts that always stay.
*/
export const headerParts = (info: HeaderInfo, width: number): HeaderPart[] => {
  const tempo = String(info.tempo)
  const always: HeaderPart[] = [
    { text: 'tBand', bold: true, color: 'cyan' },
    info.wait === undefined
      ? STATE[info.state]
      : { text: info.wait, bold: true, color: 'yellow' },
    { text: `${tempo} BPM`, strong: tempo },
  ]
  const key: HeaderPart = {
    text: `${info.songKey} ${info.scale}`,
    short: info.songKey,
    shorten: 5,
    dim: true,
  }
  const sync = info.sync?.(
    width - lineWidth([...always, { text: info.songKey }]) - GAP.length
  )
  return [
    ...always,
    ...(sync === undefined || sync === '' ? [] : [{ text: sync, drop: 3 }]),
    key,
    { text: `q ${info.quantize}`, dim: true, drop: 6 },
    { text: `click ${info.metronome ? 'on' : 'off'}`, dim: true, drop: 7 },
    { text: `sound: ${info.sound}`, dim: true, drop: 9 },
  ]
}

/**
The line at the top: as many of the header's parts as fit in `width`,
each whole.
*/
export default function Header({
  width,
  ...info
}: HeaderInfo & { readonly width: number }) {
  const parts = fitParts(headerParts(info, width), width)
  return (
    <Text wrap="truncate-end">
      {parts.map((part, index) => {
        const rest =
          part.strong !== undefined && part.text.startsWith(part.strong)
            ? part.text.slice(part.strong.length)
            : undefined
        return (
          <Text key={index}>
            {index > 0 ? GAP : ''}
            {rest === undefined ? (
              <Text
                bold={part.bold}
                dimColor={part.dim}
                color={ink(part.color)}
              >
                {part.text}
              </Text>
            ) : (
              <Text dimColor={part.dim} color={ink(part.color)}>
                <Text bold>{part.strong}</Text>
                {rest}
              </Text>
            )}
          </Text>
        )
      })}
    </Text>
  )
}
