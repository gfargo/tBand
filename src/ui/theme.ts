import type { TrackKind } from '../engine/patch.js'

/**
One colour per track, always shown next to the track's name, so nothing
depends on colour alone.
*/
export const TRACK_COLOR: Record<TrackKind, string> = {
  drums: 'red',
  bass: 'yellow',
  chords: 'cyan',
  lead: 'magenta',
}

export const TRACK_BRIGHT: Record<TrackKind, string> = {
  drums: 'redBright',
  bass: 'yellowBright',
  chords: 'cyanBright',
  lead: 'magentaBright',
}

const BLOCKS = ' ▁▂▃▄▅▆▇█'

/**
A level, 0-1, as a bar `width` cells wide.
*/
export const bar = (amount: number, width: number): string => {
  const clamped = Math.min(1, Math.max(0, amount))
  const filled = Math.round(clamped * width)
  return '▮'.repeat(filled) + '▯'.repeat(width - filled)
}

/**
A level as one block character, for meters.
*/
export const block = (amount: number): string =>
  BLOCKS[Math.min(8, Math.max(0, Math.round(amount * 8)))]!
