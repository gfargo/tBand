import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import test from 'ava'
import { Band } from '../band/band.js'
import { loadSong, newSong, saveSong, songFile } from '../song/song.js'
import { advance, RATE } from './helpers.js'

test('a new jam saves to the songs folder', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Morning' })
  t.is(band.songPath(), songFile('Morning'))
})

test('a song opened from a file saves back to that file', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'x.json')
  saveSong({ ...newSong(), name: 'Here', tempo: 97 }, file)

  const band = new Band(RATE)
  band.load(file)
  t.is(band.songPath(), file)
  band.song.tempo = 101
  t.is(band.save(), file)
  t.is(loadSong(file).tempo, 101)
  fs.rmSync(directory, { recursive: true })
})

const pause = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

test('a message clears itself, but not a newer one', async (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 60 })
  let changes = 0
  band.watch(() => {
    changes++
  })
  band.say('Silenced')
  t.is(band.message, 'Silenced')
  await pause(40)
  band.say('Tempo 120')
  await pause(40)
  // The first message's time is up, and the newer one is still there.
  t.is(band.message, 'Tempo 120')
  await pause(60)
  t.is(band.message, undefined)
  t.is(changes, 3)
})

test('a message that stays waits for the next one', async (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 30 })
  band.say('No sound: nothing to play it', { stay: true })
  await pause(80)
  t.is(band.message, 'No sound: nothing to play it')
  band.say('Tempo 120')
  await pause(80)
  t.is(band.message, undefined)
})

test('a message waiting to clear never keeps tBand running', (t) => {
  const script = [
    `import { Band } from ${JSON.stringify(
      new URL('../band/band.js', import.meta.url).href
    )}`,
    `const band = new Band(44100)`,
    `band.say('Silenced')`,
  ].join('\n')
  const started = Date.now()
  execFileSync(process.execPath, ['--input-type=module', '-e', script])
  t.true(Date.now() - started < 3000)
})

test('tapping the tempo follows the last few taps', (t) => {
  const band = new Band(RATE)
  band.tap()
  t.is(band.message, 'Tap again to set the tempo')
  for (let tap = 0; tap < 4; tap++) {
    advance(band, 0.5)
    band.tap()
  }

  t.is(band.song.tempo, 120)
  t.is(band.message, 'Tempo 120')
})

test('a pause between taps starts the tempo over', (t) => {
  const band = new Band(RATE)
  band.tap()
  advance(band, 0.5)
  band.tap()
  t.is(band.song.tempo, 120)
  // Three seconds is too long to be a beat: this tap is a fresh first one.
  advance(band, 3)
  band.tap()
  t.is(band.song.tempo, 120)
  t.is(band.message, 'Tap again to set the tempo')
  advance(band, 0.75)
  band.tap()
  t.is(band.song.tempo, 80)
})

test("tapped tempos stay in tBand's range", (t) => {
  const fast = new Band(RATE)
  fast.tap()
  advance(fast, 0.1)
  fast.tap()
  t.is(fast.song.tempo, 240)
  const slow = new Band(RATE)
  slow.tap()
  advance(slow, 2)
  slow.tap()
  t.is(slow.song.tempo, 40)
})
