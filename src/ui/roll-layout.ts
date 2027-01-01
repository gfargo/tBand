/**
Where the piano roll goes on the play screen: `below` or `beside` the
keys, or `off`.
*/
export type RollSetting = 'off' | 'below' | 'beside'

export const ROLL_SETTINGS: readonly RollSetting[] = ['off', 'below', 'beside']

/**
The setting ` moves on to.
*/
export const nextRollSetting = (setting: RollSetting): RollSetting =>
  ROLL_SETTINGS[(ROLL_SETTINGS.indexOf(setting) + 1) % ROLL_SETTINGS.length]!

/**
Where the roll ends up in a window, and what that leaves the keys.
- `below`: under the keys, `height` rows, the full width.
- `beside`: right of keys `keysWidth` columns wide, `width` columns and up
  to `height` rows.
- `editing`: the roll has the panel to itself, `height` rows, while its notes
  are edited.
- `hidden`: no roll; the keys as they were.
*/
export type RollPlacement =
  | { kind: 'below'; tallKeys: boolean; height: number }
  | {
      kind: 'beside'
      tallKeys: boolean
      keysWidth: number
      width: number
      height: number
    }
  | { kind: 'editing'; tallKeys: boolean; height: number }
  | { kind: 'hidden'; tallKeys: boolean }

/**
Rows the keys take: two lines a key with gaps between the rows, or one.
*/
export const TALL_KEYS_ROWS = 10
export const SHORT_KEYS_ROWS = 5
/**
Columns between the keys and a roll beside them.
*/
export const ROLL_GAP = 2
/**
The smallest roll below the keys: the bar numbers and two rows of notes.
*/
export const BELOW_ROWS = 3
/**
The smallest roll beside the keys: its names and a bar of sixteenths.
*/
export const BESIDE_COLUMNS = 24
/**
Columns a roll beside the keys would like: four bars of sixteenths.
*/
const ROOMY_BESIDE = 6 + 64
/**
Rows an empty roll takes below the keys.
*/
export const EMPTY_ROLL_ROWS = 3

/**
How wide the keys draw with `cell` columns a key: seven keys and the
bottom row's indent.
*/
export const keysWidth = (cell: number): number => 7 * cell + 2

/**
Columns a key gets in a panel `width` wide, as the keys draw with no roll
beside them.
*/
export const keyCell = (width: number): number =>
  Math.max(6, Math.min(12, Math.floor((width - 2) / 7)))

export type RollSpace = {
  setting: RollSetting
  /**
  The panel's columns.
  */
  width: number
  /**
  The panel's rows, under the track lanes.
  */
  height: number
  /**
  Rows the roll would take with no limit, its bar numbers included, given
  the most it could have. See `rollHeight`.
  */
  wanted: (most: number) => number
}

/**
The most rows a roll gets in `rows`: all but the last, kept blank above the
message line, unless the smallest roll needs it too.
*/
const mostRows = (rows: number): number =>
  rows - 1 >= BELOW_ROWS ? rows - 1 : rows

/**
Where the roll goes for its setting, shrinking it to fit: beside the keys
when a useful roll fits across, else below them; below the keys, on two
lines a key when the roll still fits, else one; and hidden when even the
smallest roll has no room.
*/
export const placeRoll = ({
  setting,
  width,
  height,
  wanted,
}: RollSpace): RollPlacement => {
  const tall = height >= TALL_KEYS_ROWS
  if (setting === 'off') {
    return { kind: 'hidden', tallKeys: tall }
  }

  if (setting === 'beside') {
    const cell = Math.max(
      7,
      Math.min(12, Math.floor((width - ROLL_GAP - ROOMY_BESIDE - 2) / 7))
    )
    const keys = keysWidth(cell)
    const rollWidth = width - keys - ROLL_GAP
    if (rollWidth >= BESIDE_COLUMNS && height >= BELOW_ROWS) {
      return {
        kind: 'beside',
        tallKeys: tall,
        keysWidth: keys,
        width: rollWidth,
        height: wanted(mostRows(height)),
      }
    }
  }

  // Below: a gap row, then the roll.
  const underTall = height - TALL_KEYS_ROWS - 1
  const underShort = height - SHORT_KEYS_ROWS - 1
  if (underShort < BELOW_ROWS) {
    return { kind: 'hidden', tallKeys: tall }
  }

  const rows = wanted(mostRows(underShort))
  return {
    kind: 'below',
    tallKeys: tall && mostRows(underTall) >= Math.max(BELOW_ROWS, rows),
    height: rows,
  }
}
