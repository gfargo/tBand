import { setImmediate } from 'node:timers'
import test from 'ava'
import { bounceSong, bounceSongInSlices } from '../song/export.js'
import { BAR_TICKS, newSong, type Song } from '../song/song.js'

const RATE = 22_050

const recorded = (): Song => {
  const song = newSong()
  song.loopTicks = BAR_TICKS
  song.tracks[0]!.layers = [
    {
      events: [
        { tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: 3 },
        { tick: 192, length: 0, velocity: 0.8, pad: 'snare', cycle: 3 },
      ],
    },
  ]
  song.tracks[1]!.layers = [
    { events: [{ tick: 0, length: 96, velocity: 0.9, notes: [36], cycle: 1 }] },
  ]
  return song
}

test('a bounce in slices sounds the same as one in a single go', async (t) => {
  const song = recorded()
  const whole = bounceSong(song, RATE, 2)
  const sliced = await bounceSongInSlices(song, RATE, { sliceMs: 1 })
  t.is(sliced.length, whole.length)
  t.deepEqual(sliced, whole)
})

test('a bounce in slices lets the rest of the app run and reports progress', async (t) => {
  const song = recorded()
  const progress: number[] = []
  let turns = 0
  let running = true
  const spin = () => {
    if (!running) {
      return
    }

    turns++
    setImmediate(spin)
  }

  spin()
  await bounceSongInSlices(song, RATE, {
    sliceMs: 1,
    onProgress(fraction) {
      progress.push(fraction)
    },
  })
  running = false
  t.true(progress.length > 2)
  t.true(
    progress.every(
      (value, index) => index === 0 || value >= progress[index - 1]!
    )
  )
  // Every slice is short of done; the last word says it is.
  t.true(progress.slice(0, -1).every((value) => value < 1))
  t.is(progress.at(-1), 1)
  t.true(turns > 2)
})
