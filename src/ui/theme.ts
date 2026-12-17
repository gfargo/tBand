import type { TrackKind } from '../engine/patch.js'

/**
The colour themes: `dark`, the terminal colours tBand has always used, for
a dark background, and `light`, for a white or pale one.
*/
export const THEMES = ['dark', 'light'] as const

export type Theme = (typeof THEMES)[number]

/**
The light theme's colour for each terminal colour the screens use. The
plain colours are dark enough to read on white; the bright ones are
mid-tones that read on white and under black text alike.
*/
const LIGHT: Readonly<Record<string, string>> = {
  red: '#a40e26',
  green: '#116329',
  yellow: '#7d4e00',
  blue: '#0349b4',
  magenta: '#8250df',
  cyan: '#0a6b7c',
  gray: '#57606a',
  redBright: '#e03127',
  greenBright: '#28863a',
  yellowBright: '#a16c00',
  blueBright: '#3973dd',
  magentaBright: '#a14dda',
  cyanBright: '#168293',
  // White text, used to stand out on a dark screen, is black on a pale one.
  white: 'black',
  whiteBright: 'black',
}

/**
The light theme's backgrounds, where a colour behind text differs from the
same colour as text. A lit key puts black text on its track's colour, so
the plain colours turn to the mid-tones there, which black reads on; an
unlit key's grey turns pale.
*/
const LIGHT_BACKGROUND: Readonly<Record<string, string>> = {
  red: '#e03127',
  green: '#28863a',
  yellow: '#a16c00',
  blue: '#3973dd',
  magenta: '#a14dda',
  cyan: '#168293',
  whiteBright: '#d0d7de',
  gray: '#d0d7de',
}

let current: Theme = 'dark'

/**
Draw with this theme from now on. The `theme` setting does this once, as
tBand starts.
*/
export const setTheme = (theme: Theme): void => {
  current = theme
}

export const currentTheme = (): Theme => current

/**
A colour for text in the current theme. NO_COLOR still drops every colour,
as tSoundKit's Text does.
*/
export const ink = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined ? (LIGHT[color] ?? color) : color

/**
A colour for a background in the current theme.
*/
export const paper = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined
    ? (LIGHT_BACKGROUND[color] ?? LIGHT[color] ?? color)
    : color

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
