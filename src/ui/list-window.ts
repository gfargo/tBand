/**
Which rows of a list fit in `rows` lines, around the selected one, and how
many are left out above and below. A list that doesn't fit gives a line at
each end that has rows beyond it to "↑ 3 more" or "↓ 5 more", so nothing
is hidden without a sign.
*/
export const listWindow = (
  count: number,
  selected: number,
  rows: number
): { start: number; end: number; above: number; below: number } => {
  const lines = Math.max(1, rows)
  if (count <= lines) {
    return { start: 0, end: count, above: 0, below: 0 }
  }

  const clamp = (start: number, room: number) =>
    Math.max(0, Math.min(count - room, start))
  let room = Math.max(1, lines - 2)
  let start = clamp(selected - Math.floor(room / 2), room)
  // At an end, the cue that isn't needed gives its line to a row.
  if (start === 0) {
    room = Math.max(1, lines - 1)
  } else if (start + room >= count) {
    room = Math.max(1, lines - 1)
    start = count - room
  }

  start = clamp(start, room)
  const end = Math.min(count, start + room)
  return { start, end, above: start, below: count - end }
}

/**
The cue for rows left out: "↑ 3 more", "↓ 5 more".
*/
export const moreText = (direction: 'up' | 'down', count: number): string =>
  `${direction === 'up' ? '↑' : '↓'} ${count} more`
