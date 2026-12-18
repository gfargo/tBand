import test from 'ava'
import { listWindow, moreText } from '../ui/list-window.js'

test('a list that fits shows every row and no cue', (t) => {
  t.deepEqual(listWindow(5, 2, 5), { start: 0, end: 5, above: 0, below: 0 })
})

test('a long list keeps the selected row in sight and counts the rest', (t) => {
  // At the top: one cue line, below.
  t.deepEqual(listWindow(14, 0, 6), { start: 0, end: 5, above: 0, below: 9 })
  // In the middle: a cue at each end.
  const middle = listWindow(14, 7, 6)
  t.is(middle.end - middle.start, 4)
  t.true(middle.start <= 7 && middle.end > 7)
  t.is(middle.above + middle.below + 4, 14)
  // At the bottom: one cue line, above.
  t.deepEqual(listWindow(14, 13, 6), {
    start: 9,
    end: 14,
    above: 9,
    below: 0,
  })
  // Rows and cues never take more lines than there are.
  for (let rows = 3; rows < 16; rows++) {
    for (let selected = 0; selected < 14; selected++) {
      const { start, end, above, below } = listWindow(14, selected, rows)
      const lines = end - start + (above > 0 ? 1 : 0) + (below > 0 ? 1 : 0)
      t.true(lines <= rows, `${rows} rows, row ${selected}`)
      t.true(start <= selected && selected < end)
    }
  }
})

test('the cue says which way and how many', (t) => {
  t.is(moreText('down', 8), '↓ 8 more')
  t.is(moreText('up', 1), '↑ 1 more')
})
