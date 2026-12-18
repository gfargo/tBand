import { ink, paper } from '@gfargo/tsoundkit/theme'
import type { TrackKind } from '../engine/patch.js'

/**
The screens draw with tSoundKit's shared theme, so a light terminal looks the
same in every app: `dark`, the terminal colours tBand has always used, and
`light`, for a white or pale background, picked by the `theme` setting or,
on `auto`, from the terminal's background as tBand starts.
*/
export {
  currentTheme,
  ink,
  paper,
  setTheme,
  THEME_SETTINGS,
  THEMES,
  type Theme,
  type ThemeSetting,
} from '@gfargo/tsoundkit/theme'

const DARK_TRACK: Record<TrackKind, string> = {
  drums: 'red',
  bass: 'yellow',
  chords: 'cyan',
  lead: 'magenta',
}

const DARK_TRACK_BRIGHT: Record<TrackKind, string> = {
  drums: 'redBright',
  bass: 'yellowBright',
  chords: 'cyanBright',
  lead: 'magentaBright',
}

// Each read goes through the theme, so the screens need no changes.
const themed = (
  colors: Record<TrackKind, string>,
  draw: (color: string) => string = ink
) =>
  new Proxy(colors, {
    get: (target, kind) => draw(target[kind as TrackKind]),
  })

/**
One colour per track, always shown next to the track's name, so nothing
depends on colour alone.
*/
export const TRACK_COLOR: Record<TrackKind, string> = themed(DARK_TRACK)

export const TRACK_BRIGHT: Record<TrackKind, string> = themed(DARK_TRACK_BRIGHT)

/**
Each track's colour behind text, as on a lit key.
*/
export const TRACK_PAPER: Record<TrackKind, string> = themed(DARK_TRACK, paper)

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
