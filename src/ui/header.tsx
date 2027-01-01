import React from 'react'
import { copyTitle } from '@gfargo/tsoundkit/copies'
import {
  fxPart,
  headerParts as shared,
  playPart,
  soundPart,
  tempoPart,
  unlessDefault,
  type HeaderPart,
  type HubState,
  type SoundState,
} from '@gfargo/tsoundkit/header'
import { HeaderLine } from '@gfargo/tsoundkit/ink'
import { midiPart } from '@gfargo/tsoundkit/midi-input'
import { playKey } from '@gfargo/tsoundkit/scales'
import type { LooperState } from '../song/looper.js'

export type { HeaderPart } from '@gfargo/tsoundkit/header'
export {
  fitHeader as fitParts,
  headerWidth as lineWidth,
} from '@gfargo/tsoundkit/header'

const STATE: Record<LooperState, HeaderPart> = {
  stopped: playPart({ playing: false }),
  // The loop line says what arming waits for.
  armed: { text: '◌ armed', bold: true, color: 'wait' },
  first: { text: '● REC', bold: true, color: 'record' },
  playing: playPart({ playing: true }),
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
  The MIDI devices that play tBand, by name.
  */
  readonly midi?: readonly string[]
  /**
  The other app in the jam that they play now, if one does.
  */
  readonly playingOn?: string | undefined
  /**
  The whole band is muted, from a MIDI controller.
  */
  readonly muted?: boolean
  /**
  What tFx says while tBand sends to it.
  */
  readonly fx?: HubState
  /**
  Who's leading, with `--sync`: a part with its short text, which is a
  problem (never dropped) when tBand can't keep in time.
  */
  readonly sync?: () => HeaderPart | undefined
}

/**
The header's parts, in order: the app, the looper, the tempo and the key
always; a sound problem, never left out; then who's leading, the scale,
the grid and the click, each only when it isn't the usual, which go in
about the reverse order when the window is narrow; and the MIDI keyboard's
name and the tFx link, which go first. The sync part shortens before the
scale drops, and out of time is a problem that stays.
*/
export const headerParts = (info: HeaderInfo): HeaderPart[] => {
  const always: HeaderPart[] = [
    { text: copyTitle('tBand'), bold: true, color: 'cyan' },
    info.wait === undefined
      ? STATE[info.state]
      : { text: info.wait, bold: true, color: 'wait' },
    tempoPart(info.tempo),
    ...(info.muted ? [{ text: 'muted', bold: true, color: 'wait' }] : []),
  ]
  const sound = info.sound === undefined ? undefined : soundPart(info.sound)
  const sync = info.sync?.()
  return shared([
    ...always,
    sync,
    {
      // The jam's key, when it is in one, is what the notes are kept to.
      text:
        playKey.scale === undefined
          ? `${info.songKey} ${info.scale}`
          : `key: ${playKey.text}`,
      short: playKey.scale === undefined ? info.songKey : playKey.text,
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
    midiPart(info.midi ?? [], { playing: info.playingOn }),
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
  return <HeaderLine parts={headerParts(info)} width={width} />
}
