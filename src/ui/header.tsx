import React from 'react'
import {
  fxPart,
  headerParts as shared,
  headerWidth,
  HEADER_GAP,
  soundPart,
  unlessDefault,
  type HeaderPart,
  type SoundState,
} from '@gfargo/tsoundkit/header'
import { HeaderLine } from '@gfargo/tsoundkit/ink'
import type { LooperState } from '../song/looper.js'

export type { HeaderPart } from '@gfargo/tsoundkit/header'
export {
  fitHeader as fitParts,
  headerWidth as lineWidth,
} from '@gfargo/tsoundkit/header'

/**
What tFx says about tBand's strip. tSoundKit doesn't export its protocol's
types, so it's named from fxPart.
*/
type HubState = NonNullable<Parameters<typeof fxPart>[0]>

const STATE: Record<LooperState, HeaderPart> = {
  stopped: { text: '■ stopped' },
  // The loop line says what arming waits for.
  armed: { text: '◌ armed', bold: true, color: 'wait' },
  first: { text: '● REC', bold: true, color: 'record' },
  playing: { text: '▶ playing', bold: true, color: 'playing' },
  overdub: { text: '● OVERDUB', bold: true, color: 'record' },
}

/**
The grid new notes snap to when nothing else is picked: the header leaves
it out.
*/
export const USUAL_QUANTIZE = '1/16'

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
  How the sound plays: nothing shows while a player works.
  */
  readonly sound?: SoundState
  /**
  What tFx says while tBand sends to it.
  */
  readonly fx?: HubState
  /**
  Who's leading, with `--sync`: the longest of its texts that fits in the
  room given.
  */
  readonly sync?: (room: number) => string
}

/**
The header's parts, in order: the app, the looper, the tempo and the key
always; a sound problem, never left out; then who's leading, the scale,
the grid and the click, each only when it isn't the usual, which go in
about the reverse order when the window is narrow; and the tFx link, which
goes first. The sync text is the longest that fits beside the parts that
always stay.
*/
export const headerParts = (info: HeaderInfo, width: number): HeaderPart[] => {
  const tempo = String(info.tempo)
  const always: HeaderPart[] = [
    { text: 'tBand', bold: true, color: 'cyan' },
    info.wait === undefined
      ? STATE[info.state]
      : { text: info.wait, bold: true, color: 'wait' },
    { text: `${tempo} BPM`, strong: tempo },
  ]
  const sound = info.sound === undefined ? undefined : soundPart(info.sound)
  const sync = info.sync?.(
    width -
      headerWidth([
        ...always,
        { text: info.songKey },
        ...(sound === undefined ? [] : [sound]),
      ]) -
      HEADER_GAP.length
  )
  return shared([
    ...always,
    sync !== undefined && sync !== '' && { text: sync, drop: 3 },
    {
      text: `${info.songKey} ${info.scale}`,
      short: info.songKey,
      shorten: 5,
      dim: true,
    },
    unlessDefault(info.quantize, USUAL_QUANTIZE, {
      text: `q ${info.quantize}`,
      dim: true,
      drop: 6,
    }),
    info.metronome && { text: 'click', dim: true, drop: 7 },
    sound,
    fxPart(info.fx),
  ])
}

/**
The line at the top: as many of the header's parts as fit in `width`,
each whole.
*/
export default function Header({
  width,
  ...info
}: HeaderInfo & { readonly width: number }) {
  return <HeaderLine parts={headerParts(info, width)} width={width} />
}
