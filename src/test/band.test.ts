import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import process from 'node:process'
import path from 'node:path'
import test from 'ava'
import { delay, eventually, temporaryFolder } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import {
  hasNotes,
  loadSong,
  newSong,
  saveSong,
  songFile,
  trackEvents,
} from '../song/song.js'
import { advance, bandOnFakeTime, RATE, tap as tapKey } from './helpers.js'

test('a new jam saves to the songs folder', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Morning' })
  t.is(band.songPath(), songFile('Morning'))
})

test('a song opened from a file saves back to that file', (t) => {
  const directory = temporaryFolder('tband-')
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

test('a message clears itself, but not a newer one', async (t) => {
  const { band, time } = bandOnFakeTime(newSong(), { messageTime: 60 })
  let changes = 0
  band.watch(() => {
    changes++
  })
  band.say('Silenced')
  t.is(band.message, 'Silenced')
  time.advance(0.04)
  band.say('Tempo 120')
  time.advance(0.04)
  // The first message's time is up, and the newer one is still there.
  t.is(band.message, 'Tempo 120')
  time.advance(0.06)
  t.is(band.message, undefined)
  // The watchers wake as the last one fades, to draw it gone.
  t.true(await eventually(() => changes === 3))
})

test('a message that stays waits for the next one', async (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 30 })
  band.say('No sound: nothing to play it', { stay: true })
  await delay(80)
  t.is(band.message, 'No sound: nothing to play it')
  band.say('Tempo 120')
  await delay(80)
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

/**
A band with its own song file and another song saved beside it.
*/
const bandWithAnother = () => {
  const directory = temporaryFolder('tband-')
  const other = path.join(directory, 'other.json')
  saveSong({ ...newSong(), name: 'Other' }, other)
  const band = new Band(RATE, { ...newSong(), name: 'Take' })
  band.file = path.join(directory, 'take.json')
  band.setTempo(120)
  band.song.metronome = false
  return { band, other, directory }
}

test('opening another song during the first take keeps the take', (t) => {
  const { band, other, directory } = bandWithAnother()
  band.record()
  advance(band, 0.2)
  tapKey(band, 'x')
  advance(band, 1.5)
  t.is(band.looper.state, 'first')
  t.true(band.open(other))
  t.is(band.song.name, 'Other')
  t.is(band.message, 'Saved take.json and opened Other')
  const saved = loadSong(path.join(directory, 'take.json'))
  t.true(hasNotes(saved))
  t.is(trackEvents(saved.tracks[0]!).length, 1)
  fs.rmSync(directory, { recursive: true })
})

test('opening another song while overdubbing keeps the pass being recorded', (t) => {
  const { band, other, directory } = bandWithAnother()
  band.record()
  advance(band, 0.2)
  tapKey(band, 'x')
  advance(band, 1.8)
  // Closing the first loop keeps recording on top.
  band.record()
  t.is(band.looper.state, 'overdub')
  advance(band, 0.3)
  tapKey(band, 'x')
  t.true(band.open(other))
  const saved = loadSong(path.join(directory, 'take.json'))
  t.is(trackEvents(saved.tracks[0]!).length, 2)
  fs.rmSync(directory, { recursive: true })
})

test('changing chords keeps the notes both chords share ringing', (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 0 })
  // A sound card clock that moves on a little every time it is read.
  let reads = 0
  band.output = {
    kind: 'stream',
    name: 'fake',
    latency: 0,
    heardFrame: () => band.engine.frame,
    playFrame: () => band.engine.frame + 100 + reads++,
    close() {},
  }
  band.selectTrack(2)
  band.keyDown('z')
  band.engine.render(512)
  band.keyDown('c')
  advance(band, 0.25)
  const track = band.engine.tracks[2] as unknown as {
    synthVoices: Array<{ held: boolean; note: number }>
  }
  const voices = track.synthVoices
  const held = voices.filter((voice) => voice.held).map((voice) => voice.note)
  t.is(held.length, 4)
  t.true(held.includes(51))
  t.true(held.includes(55))
})

test('a problem stays until Esc, behind newer messages, and the help keeps it', (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 0 })
  band.problem('No sound: nothing to play it', { id: 'sound' })
  t.is(band.shownProblem(), 'No sound: nothing to play it')
  band.say('Bass: Round Sub')
  // The newer message shows over it; the problem is still there for after.
  t.is(band.message, 'Bass: Round Sub')
  t.is(band.shownProblem(), undefined)
  band.say(undefined)
  t.is(band.shownProblem(), 'No sound: nothing to play it')
  // A problem newer than the message shows over it in turn.
  band.say('Bass: Round Sub')
  band.problem('No sound: the player stopped', { id: 'sound' })
  t.is(band.message, undefined)
  t.is(band.shownProblem(), 'No sound: the player stopped')
  t.true(band.dismissProblems())
  // Esc hid the problem; the message under it shows again.
  t.is(band.message, 'Bass: Round Sub')
  t.false(band.dismissProblems())
  t.deepEqual(band.recallProblems(), ['! No sound: the player stopped'])
  band.resolve('sound')
  t.deepEqual(band.recallProblems(), [])
})

test('Esc with no problem up leaves the message showing', (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 60 })
  band.say('Tempo 120')
  t.false(band.dismissProblems())
  t.is(band.message, 'Tempo 120')
})

test('a problem given again after Esc shows again', (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 0 })
  band.problem('No sound: nothing to play it', { id: 'sound' })
  t.true(band.dismissProblems())
  t.is(band.shownProblem(), undefined)
  t.deepEqual(band.recallProblems(), ['! No sound: nothing to play it'])
  band.problem('No sound: nothing to play it', { id: 'sound' })
  t.is(band.shownProblem(), 'No sound: nothing to play it')
})

test('unsay takes down only the word it names', (t) => {
  const band = new Band(RATE, newSong(), { messageTime: 30 })
  band.say('Tempo 120')
  t.is(band.message, 'Tempo 120')
  band.unsay('Saved')
  // Only the word it names comes down.
  t.is(band.message, 'Tempo 120')
  band.unsay('Tempo 120')
  t.is(band.message, undefined)
})

test('a bounce never writes over a WAV that is there, and says so', async (t) => {
  const directory = temporaryFolder('tband-')
  const file = path.join(directory, 'loop.wav')
  fs.writeFileSync(file, 'mine')
  const band = new Band(RATE)
  t.is(await band.bounceWav(file), undefined)
  t.is(fs.readFileSync(file, 'utf8'), 'mine')
  t.is(band.message, 'loop.wav is there already; nothing was saved')
  // A free name is written as before.
  const free = path.join(directory, 'free.wav')
  t.is(await band.bounceWav(free), free)
  t.true(fs.statSync(free).size > 44)
  fs.rmSync(directory, { recursive: true })
})
