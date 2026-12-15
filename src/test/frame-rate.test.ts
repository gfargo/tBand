import { setTimeout as wait } from 'node:timers/promises'
import test from 'ava'
import type { Band } from '../band/band.js'
import { animate } from '../ui/app.js'

/**
Just enough of a band to animate: playing, or still, with a listener to
call on each change.
*/
const fakeBand = (running: boolean) => {
  const band = {
    listener: undefined as (() => void) | undefined,
    listen(listener: () => void) {
      band.listener = listener
      return () => {
        band.listener = undefined
      }
    },
    engine: { tracks: [] },
    looper: { running, state: running ? 'playing' : 'stopped' },
  }
  return band
}

test('the screen redraws as often as the frame rate says while the band plays', async (t) => {
  const counts = { slow: 0, fast: 0 }
  const stopSlow = animate(fakeBand(true) as unknown as Band, 5, () => {
    counts.slow++
  })
  const stopFast = animate(fakeBand(true) as unknown as Band, 50, () => {
    counts.fast++
  })
  await wait(450)
  stopSlow()
  stopFast()
  // Five a second is a redraw every 200 ms: twice in 450 ms.
  t.true(counts.slow >= 1 && counts.slow <= 3, String(counts.slow))
  t.true(counts.fast > counts.slow * 3, `${counts.fast} to ${counts.slow}`)
  const done = { ...counts }
  await wait(250)
  t.deepEqual(counts, done)
})

test('a still band redraws only when it changes, a frame apart at most', async (t) => {
  const band = fakeBand(false)
  let redraws = 0
  const stop = animate(band as unknown as Band, 10, () => {
    redraws++
  })
  await wait(150)
  t.is(redraws, 0)
  for (let change = 0; change < 20; change++) {
    band.listener!()
  }

  // The first change draws at once; the rest wait for the next frame.
  t.is(redraws, 1)
  await wait(150)
  t.is(redraws, 2)
  await wait(150)
  t.is(redraws, 2)
  stop()
  t.is(band.listener, undefined)
})
