import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { Autosaver } from '../band/autosave.js'
import { Band } from '../band/band.js'
import { loadSong, newSong, saveSong } from '../song/song.js'
import { RATE } from './helpers.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
Wait for the save timer, then for the save it starts, which is written in
the background.
*/
const saved = async (autosaver: Autosaver, ms = 40) => {
  await wait(ms)
  await autosaver.settled()
}

const withFile = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  return path.join(directory, 'jam.json')
}

const recordOne = (band: Band) => {
  band.looper.addLayer(
    0,
    [{ tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: -1 }],
    384
  )
}

test('nothing recorded makes no file', async (t) => {
  const band = new Band(RATE, newSong())
  band.file = withFile()
  const autosaver = new Autosaver(band, { delay: 10 })
  band.setTempo(120)
  band.toggleMetronome()
  await saved(autosaver)
  t.false(fs.existsSync(band.file))
  t.is(autosaver.saves, 0)
  autosaver.stop()
})

test('a new layer is saved a moment later, once', async (t) => {
  const band = new Band(RATE, newSong())
  band.file = withFile()
  const autosaver = new Autosaver(band, { delay: 10 })
  recordOne(band)
  band.setTempo(110)
  t.false(fs.existsSync(band.file))
  await saved(autosaver)
  t.is(autosaver.saves, 1)
  t.is(loadSong(band.file).tempo, 110)
  t.regex(band.message ?? '', /saves as you go/v)

  // A change that leaves the song as it was saves nothing new.
  band.say('hello')
  await saved(autosaver)
  t.is(autosaver.saves, 1)

  band.undo()
  band.setTempo(100)
  recordOne(band)
  await saved(autosaver)
  t.is(autosaver.saves, 2)
  t.is(loadSong(band.file).tempo, 100)
  autosaver.stop()
})

test('opening a saved song does not rewrite it', async (t) => {
  const file = withFile()
  const band = new Band(RATE, newSong())
  recordOne(band)
  saveSong(band.song, file)
  const before = fs.statSync(file).mtimeMs
  const opened = new Band(RATE, loadSong(file))
  opened.file = file
  const autosaver = new Autosaver(opened, { delay: 10 })
  opened.say('Loaded')
  await saved(autosaver)
  t.is(autosaver.saves, 0)
  t.is(fs.statSync(file).mtimeMs, before)
  autosaver.stop()
})

test('after stop, nothing more is saved', async (t) => {
  const band = new Band(RATE, newSong())
  band.file = withFile()
  const autosaver = new Autosaver(band, { delay: 10 })
  recordOne(band)
  autosaver.stop()
  await saved(autosaver)
  t.false(fs.existsSync(band.file))
})

test('opening a song writes nothing until something in it changes', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const other = path.join(directory, 'other.json')
  const song = { ...newSong(), name: 'Other', loopTicks: 384 }
  song.tracks[0]!.layers.push({
    events: [{ tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: -1 }],
  })
  saveSong(song, other)
  const written = fs.statSync(other).mtimeMs
  const band = new Band(RATE, newSong())
  band.file = path.join(directory, 'jam.json')
  const autosaver = new Autosaver(band, { delay: 10 })
  band.open(other)
  await saved(autosaver, 60)
  t.is(fs.statSync(other).mtimeMs, written)
  t.is(autosaver.saves, 0)
  // A change after opening is saved as before.
  band.setTempo(101)
  await saved(autosaver, 60)
  t.is(autosaver.saves, 1)
  t.is(loadSong(other).tempo, 101)
  autosaver.stop()
  fs.rmSync(directory, { recursive: true })
})
