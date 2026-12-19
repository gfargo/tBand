import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { fadeEdges, noise } from '@gfargo/tsoundkit/dsp'
import { Autosaver } from '../band/autosave.js'
import { Band } from '../band/band.js'
import { SYNTH_RATE } from '../drums/synth.js'
import type { EngineEvent } from '../engine/engine.js'
import { newSong, saveSong } from '../song/song.js'
import { advance, RATE } from './helpers.js'

/**
The click tBand made itself before it used tSoundKit's, kept here to show
the shared one sounds the same.
*/
const oldClick = (frequency: number): Float32Array => {
  const length = Math.round(SYNTH_RATE * 0.03)
  const out = new Float32Array(length)
  const random = noise(7)
  for (let index = 0; index < length; index++) {
    const t = index / SYNTH_RATE
    out[index] =
      Math.exp(-t / 0.006) *
      (0.8 * Math.sin(2 * Math.PI * frequency * t) + 0.1 * random())
  }

  return fadeEdges(out, SYNTH_RATE, 0.0005, 0.003)
}

const clicksPlayed = (band: Band) => {
  const played: Array<{ frame: number; accent: boolean }> = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    if (event.type === 'click') {
      played.push({ frame: band.engine.frame, accent: event.accent })
    }

    apply(event)
  }

  return played
}

const playedClick = (band: Band, accent: boolean): Float32Array => {
  const { clicks } = band.engine as unknown as {
    clicks: { high: Float32Array; low: Float32Array }
  }
  return accent ? clicks.high : clicks.low
}

test('the shared click is the one tBand always played', (t) => {
  const band = new Band(RATE)
  t.deepEqual([...playedClick(band, true)], [...oldClick(2000)])
  t.deepEqual([...playedClick(band, false)], [...oldClick(1400)])
})

test('the count-in clicks every beat, higher on the bar', (t) => {
  const band = new Band(RATE)
  band.setTempo(120)
  const played = clicksPlayed(band)
  band.record()
  advance(band, 2.2)
  t.deepEqual(
    played.map((click) => click.accent),
    [true, false, false, false, true]
  )
  // Half a second apart at 120 BPM, give or take one block.
  for (const [index, click] of played.entries()) {
    t.true(
      Math.abs(click.frame - played[0]!.frame - index * RATE * 0.5) <= 441,
      `click ${index} at ${click.frame}`
    )
  }
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))

const recordOne = (band: Band) => {
  band.looper.addLayer(
    0,
    [{ tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: -1 }],
    384
  )
}

test('saving as you go writes the whole song and leaves no stray file', (t) => {
  const directory = temporary()
  const band = new Band(RATE, newSong())
  band.file = path.join(directory, 'jam.json')
  const autosaver = new Autosaver(band, { delay: 10_000 })
  recordOne(band)
  t.is(autosaver.flush(), band.file)
  t.deepEqual(fs.readdirSync(directory), ['jam.json'])
  t.is(autosaver.flush(), undefined)
  t.is(autosaver.saves, 1)
  autosaver.stop()
})

test('a save that fails says so until a save works, and keeps trying', async (t) => {
  const directory = temporary()
  // A file where the folder should be, so nothing can be written.
  const blocked = path.join(directory, 'blocked')
  fs.writeFileSync(blocked, '')
  const band = new Band(RATE, newSong(), { messageTime: 5 })
  band.file = path.join(blocked, 'jam.json')
  const autosaver = new Autosaver(band, { delay: 10 })
  recordOne(band)
  await wait(40)
  await autosaver.settled()
  t.regex(band.shownProblem() ?? '', /^Couldn't save: /v)
  // Once the folder can be made, the next change is saved and the problem goes.
  fs.rmSync(blocked)
  band.setTempo(130)
  await wait(40)
  await autosaver.settled()
  t.true(fs.existsSync(band.file))
  t.is(autosaver.saves, 1)
  t.notRegex(band.shownProblem() ?? '', /^Couldn't save: /v)
  autosaver.stop()
})

test('a saved song is written in one go', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'songs', 'x.json')
  saveSong({ ...newSong(), name: 'X' }, file)
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['x.json'])
  t.is(
    (JSON.parse(fs.readFileSync(file, 'utf8')) as { name: string }).name,
    'X'
  )
})
