import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { decodeWav, encodeWav } from '@gfargo/tsoundkit/wav'
import { delay, eventually, temporaryFolder } from '@gfargo/tsoundkit/testing'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import { detectHits } from '../analysis/drums.js'
import { segmentNotes } from '../analysis/notes.js'
import { prepare } from '../analysis/prepare.js'
import { Band } from '../band/band.js'
import { analyse } from '../convert/analyse.js'
import { Converter, type ConvertWorker } from '../convert/converter.js'
import { convertJobs } from '../convert/jobs.js'
import { buildKit, makeKit } from '../convert/kit.js'
import {
  fitRecording,
  hitsToEvents,
  leftOut,
  notesToEvents,
  octaveShift,
} from '../convert/to-song.js'
import { KITS } from '../drums/kits.js'
import type { PadId } from '../drums/pads.js'
import { kitSounds } from '../drums/sounds.js'
import { drumSounds } from '../sounds/drums.js'
import { kitsDirectory } from '../sounds/user-kits.js'
import { BAR_TICKS } from '../song/song.js'
import { hum, RATE } from './helpers.js'

process.env['XDG_CONFIG_HOME'] = temporaryFolder('tband-config-')

const cMinor = { root: 0, mode: 'minor' as const }
const BEAT = 60 / 96

const drumLoop = (pattern: string, step = BEAT / 4): Float32Array => {
  const kit = kitSounds(KITS[1]!)
  const names: Record<string, PadId> = {
    K: 'kick',
    S: 'snare',
    h: 'closedHat',
    O: 'openHat',
  }
  const out = new Float32Array(Math.round((pattern.length * step + 0.6) * RATE))
  for (const [index, letter] of [...pattern].entries()) {
    const pad = names[letter]
    if (pad === undefined) {
      continue
    }

    const sound = kit.sounds[pad]
    const at = Math.round((0.02 + index * step) * RATE)
    for (
      let sample = 0;
      sample < sound.length && at + sample < out.length;
      sample++
    ) {
      out[at + sample]! += sound[sample]! * 0.7
    }
  }

  return out
}

test('a hummed melody becomes the right notes', (t) => {
  const melody = [60, 63, 65, 67, 70, 67]
  const { notes } = analyse(hum(melody, BEAT), RATE, 'notes')
  t.deepEqual(
    notes.map((note) => Math.round(note.pitch)),
    melody
  )
  for (const [index, note] of notes.entries()) {
    t.true(
      Math.abs(note.start - (0.05 + index * BEAT)) < 0.05,
      `note ${index} starts at ${note.start}`
    )
  }
})

test('notes land on the grid, in the scale and in the track range', (t) => {
  const { notes } = analyse(hum([61, 64, 66, 68], BEAT), RATE, 'notes')
  const placement = { startTick: 0, tempo: 96, loopTicks: 0, grid: 24 }
  const musical = {
    key: cMinor,
    scale: 'pentatonic' as const,
    octave: 0,
    snap: 'scale' as const,
  }
  const bass = notesToEvents(notes, 'bass', musical, placement)
  t.is(bass.loopTicks, BAR_TICKS)
  t.deepEqual(
    bass.events.map((event) => event.tick),
    [0, 96, 192, 288]
  )
  for (const event of bass.events) {
    const note = event.notes![0]!
    t.true([0, 3, 5, 7, 10].includes(note % 12), `${note} is in the scale`)
    t.true(note >= 30 && note < 55, `${note} is a bass note`)
  }

  const chords = notesToEvents(notes, 'chords', musical, placement)
  t.true(chords.events.every((event) => event.notes!.length >= 3))
})

test('with no loop, only as much of a recording as fits is listened to', (t) => {
  // At 192 BPM, 20 notes a beat of 96 BPM apart: ten bars of 192, two past
  // the longest loop.
  const melody = Array.from(
    { length: 20 },
    (_, index) => [60, 63, 65, 67, 70, 67][index % 6]!
  )
  const audio = hum(melody, BEAT)
  const placement = { startTick: 0, tempo: 192, loopTicks: 0, grid: 24 }
  const fitted = fitRecording(audio, RATE, placement)
  // Eight bars of 1.25 seconds, and a second more.
  t.is(fitted.length, 11 * RATE)
  t.is(fitRecording(audio, RATE, { ...placement, loopTicks: BAR_TICKS }), audio)
  const short = hum([60, 63], BEAT)
  t.is(fitRecording(short, RATE, placement), short)

  const musical = {
    key: cMinor,
    scale: 'pentatonic' as const,
    octave: 0,
    snap: 'scale' as const,
  }
  const all = analyse(audio, RATE, 'notes')
  const heard = analyse(fitted, RATE, 'notes')
  t.is(heard.seconds, 11)
  const whole = notesToEvents(all.notes, 'lead', musical, placement)
  const part = notesToEvents(heard.notes, 'lead', musical, placement)
  t.is(part.loopTicks, 8 * BAR_TICKS)
  t.is(part.events.length, 16)
  // The same notes; levels move in the fourth decimal place at most.
  const unlevelled = (events: typeof part.events) =>
    events.map(({ velocity, ...event }) => event)
  t.deepEqual(unlevelled(part.events), unlevelled(whole.events))
  for (const [index, event] of part.events.entries()) {
    t.true(Math.abs(event.velocity - whole.events[index]!.velocity) < 0.001)
  }

  t.is(
    leftOut({ ...part, cut: true }, 'note'),
    'Left out the recording past 8 bars.'
  )
})

test('octave shifts move a melody near the middle of a range', (t) => {
  t.is(octaveShift([60, 62, 64], 43), -24)
  t.is(octaveShift([60, 62, 64], 67), 0)
  t.is(octaveShift([], 40), 0)
})

test('drum hits are found and sorted', (t) => {
  const audio = drumLoop('K.h.S.h.K.K.S.h.')
  const prepared = prepare(audio, RATE)
  const hits = detectHits(prepared.data, prepared.rate)
  t.deepEqual(
    hits.map((hit) => hit.pad),
    [
      'kick',
      'closedHat',
      'snare',
      'closedHat',
      'kick',
      'kick',
      'snare',
      'closedHat',
    ]
  )
  const placed = hitsToEvents(hits, {
    startTick: 0,
    tempo: 96,
    loopTicks: 0,
    grid: 24,
  })
  t.deepEqual(
    placed.events.map((event) => event.tick),
    [0, 48, 96, 144, 192, 240, 288, 336]
  )
})

test('a kit made from hits has a sample for each kind of hit', (t) => {
  const audio = drumLoop('K...S...h...K...')
  const prepared = prepare(audio, RATE)
  const hits = detectHits(prepared.data, prepared.rate)
  const kit = makeKit(hits, audio, RATE, prepared.rate)
  t.deepEqual(Object.keys(kit.samples).toSorted(), [
    'closedHat',
    'kick',
    'snare',
  ])
  t.deepEqual(kit.pads, ['kick', 'snare', 'closedHat', 'kick'])
  t.true(kit.samples.kick!.length > 1000)
})

test('the Convert screen adds a file as a layer that undo removes', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'line.wav')
  fs.writeFileSync(file, encodeWav(hum([60, 63, 67, 70], BEAT), RATE, 1))
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = new Converter(band, { files: [file], directory })
  const { items } = converter.getState()
  t.true(
    items[0]!.value.startsWith('line.wav') ||
      items[0]!.value.includes('line.wav')
  )
  converter.run()
  await delay(2000)
  const lead = band.song.tracks[3]!
  t.is(lead.layers.length, 1)
  t.is(lead.layers[0]!.events.length, 4)
  t.is(band.song.loopTicks, BAR_TICKS)
  t.regex(converter.getState().status ?? '', /Added 4 notes/v)
  band.undo()
  t.is(lead.layers.length, 0)
  await converter.dispose()
})

test('on the worker, the Convert screen adds the same notes, and the keys go on meanwhile', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'line.wav')
  fs.writeFileSync(file, encodeWav(hum([60, 63, 67, 70], BEAT), RATE, 1))
  const worker = createAudioWorker({ modules: [convertJobs] })
  t.teardown(async () => worker.close())
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = new Converter(band, { files: [file], directory, worker })
  converter.run()
  t.true(converter.getState().busy)
  t.regex(converter.getState().status ?? '', /Reading line… \(Esc stops\)/v)
  t.true(await eventually(() => !converter.getState().busy, { ms: 10_000 }))
  const lead = band.song.tracks[3]!
  t.is(lead.layers[0]!.events.length, 4)
  t.regex(converter.getState().status ?? '', /Added 4 notes/v)

  // The same as listening on the main thread.
  const there = new Band(RATE)
  there.selectTrack(3)
  const inline = new Converter(there, { files: [file], directory })
  inline.run()
  t.true(await eventually(() => !inline.getState().busy, { ms: 10_000 }))
  t.deepEqual(there.song.tracks[3]!.layers, band.song.tracks[3]!.layers)
  await converter.dispose()
  await inline.dispose()
})

test('on the worker, Esc stops a conversion and nothing is added', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'line.wav')
  fs.writeFileSync(file, encodeWav(hum([60, 63, 67, 70], BEAT), RATE, 1))
  const worker = createAudioWorker({ modules: [convertJobs] })
  t.teardown(async () => worker.close())
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = new Converter(band, { files: [file], directory, worker })
  converter.run()
  t.true(converter.cancel())
  t.false(converter.getState().busy)
  t.is(converter.getState().status, 'Stopped converting')
  await delay(500)
  t.is(band.song.tracks[3]!.layers.length, 0)
  t.false(converter.cancel())
  await converter.dispose()
})

test('the Convert screen listens to a long file only as far as it fits', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'long.wav')
  const melody = Array.from({ length: 20 }, (_, index) =>
    index % 2 === 0 ? 60 : 67
  )
  fs.writeFileSync(file, encodeWav(hum(melody, BEAT), RATE, 1))
  const band = new Band(RATE)
  band.setTempo(192)
  band.selectTrack(3)
  const converter = new Converter(band, { files: [file], directory })
  converter.run()
  for (let tries = 0; tries < 100 && converter.getState().busy; tries++) {
    // eslint-disable-next-line no-await-in-loop
    await delay(100)
  }

  t.is(band.song.loopTicks, 8 * BAR_TICKS)
  t.is(band.song.tracks[3]!.layers[0]!.events.length, 16)
  t.regex(
    converter.getState().status ?? '',
    /Left out the recording past 8 bars\./v
  )
  await converter.dispose()
})

test('the Convert screen makes a drum kit you can pick', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'box.wav')
  fs.writeFileSync(file, encodeWav(drumLoop('K...S...h...K.S.'), RATE, 1))
  const band = new Band(RATE)
  const converter = new Converter(band, { files: [file], directory })
  // Turn into: a new kit and the beat that plays it.
  converter.change(1, 1)
  converter.change(1, 1)
  converter.run()
  await delay(2000)
  t.is(band.song.tracks[0]!.sound.name, 'box kit')
  t.true(band.sounds().some((sound) => sound.name === 'box kit'))
  t.is(band.song.tracks[0]!.layers[0]!.events.length, 5)
  await converter.dispose()
})

/**
A worker that runs every job on the real one and notes its name, so a test
can tell what ran off the main thread.
*/
const watched = (worker: ConvertWorker) => {
  const jobs: string[] = []
  const run: ConvertWorker['run'] = async (job, input, options) => {
    jobs.push(job)
    return worker.run(job, input, options)
  }

  const spy: ConvertWorker = { run }
  return { jobs, worker: spy }
}

test.serial(
  'on the worker, the kit is made, written and read back off the main thread',
  async (t) => {
    const directory = temporaryFolder('tband-wav-')
    const file = path.join(directory, 'tap.wav')
    fs.writeFileSync(file, encodeWav(drumLoop('K...S...h...K.S.'), RATE, 1))
    const real = createAudioWorker({ modules: [convertJobs] })
    t.teardown(async () => real.close())
    const { jobs, worker } = watched(real)
    const band = new Band(RATE)
    const converter = new Converter(band, { files: [file], directory, worker })
    // Turn into: a new kit alone.
    converter.change(1, 1)
    const said: string[] = []
    converter.subscribe(() => {
      const { status, busy } = converter.getState()
      if (busy && status !== undefined && said.at(-1) !== status) {
        said.push(status)
      }
    })
    converter.run()
    t.true(await eventually(() => !converter.getState().busy, { ms: 10_000 }))
    t.deepEqual(jobs, ['readWav', 'analyse', 'makeKit'])
    // A short status while it writes, and the keys go on meanwhile.
    t.true(
      said.some((status) =>
        status.includes('Writing the kit "tap kit"… (Esc stops)')
      )
    )
    t.regex(converter.getState().status ?? '', /Made the kit "tap kit"/v)
    t.is(band.song.tracks[0]!.sound.name, 'tap kit')
    t.true(band.sounds().some((sound) => sound.name === 'tap kit'))
    const folder = path.join(kitsDirectory('drums'), 'tap-kit')
    t.true(fs.existsSync(path.join(folder, 'kick.wav')))
    const kitFile = path.join(kitsDirectory('drums'), 'tap-kit.json')
    t.true(fs.existsSync(kitFile))
    // No temporary files left from writing each WAV in one step.
    const files = fs.readdirSync(folder)
    t.deepEqual(
      files.filter((name) => !name.endsWith('.wav')),
      []
    )

    // The kit plays what was read back on the worker: the same as making it
    // here, from the same file.
    const audio = decodeWav(fs.readFileSync(file)).data
    const there = temporaryFolder('tband-kit-')
    const analysed = analyse(audio, RATE, 'hits')
    const here = buildKit({
      hits: analysed.hits,
      audio,
      rate: RATE,
      analysisRate: analysed.analysisRate,
      directory: there,
      file: path.join(there, 'kit.json'),
      text: '{}',
    })
    const plain = { tune: 0, decay: 1, level: 1, pan: 0 }
    t.true(here.made.length > 2)
    for (const pad of here.made) {
      t.deepEqual(drumSounds('tap kit', pad, plain), here.sounds[pad])
    }

    await converter.dispose()
  }
)

test.serial('on the worker, Esc stops a kit as it is written', async (t) => {
  const directory = temporaryFolder('tband-wav-')
  const file = path.join(directory, 'stop.wav')
  fs.writeFileSync(file, encodeWav(drumLoop('K...S...h...K.S.'), RATE, 1))
  const real = createAudioWorker({ modules: [convertJobs] })
  t.teardown(async () => real.close())
  // The kit's job waits until it's cancelled.
  const run: ConvertWorker['run'] = async (job, input, options) => {
    if (job !== 'makeKit') {
      return real.run(job, input, options)
    }

    return new Promise((resolve) => {
      options?.signal?.addEventListener('abort', () => {
        resolve({ ok: false, reason: 'cancelled', error: 'cancelled' })
      })
    })
  }

  const worker: ConvertWorker = { run }
  const band = new Band(RATE)
  const before = band.song.tracks[0]!.sound.name
  const converter = new Converter(band, { files: [file], directory, worker })
  converter.change(1, 1)
  converter.run()
  t.true(
    await eventually(
      () => (converter.getState().status ?? '').includes('Writing the kit'),
      { ms: 10_000 }
    )
  )
  t.true(converter.getState().busy)
  t.is(converter.activity(), 'converting')
  t.true(converter.cancel())
  await delay(50)
  t.false(converter.getState().busy)
  t.is(converter.getState().status, 'Stopped converting')
  t.is(converter.activity(), undefined)
  t.is(band.song.tracks[0]!.sound.name, before)
  await converter.dispose()
})

test('the Convert screen says what quitting would lose', async (t) => {
  const band = new Band(RATE)
  band.song.metronome = false
  const converter = new Converter(band, {
    recorder: {
      name: 'fake',
      command: process.execPath,
      args: [
        '-e',
        'setInterval(() => process.stdout.write(Buffer.alloc(4410)), 50)',
      ],
    },
    directory: temporaryFolder('tband-mic-'),
  })
  t.is(converter.activity(), undefined)
  converter.run()
  t.is(converter.activity(), 'recording')
  // Enter again stops it before the take starts.
  converter.run()
  t.true(await eventually(() => converter.activity() === undefined))
  await converter.dispose()
})

test('a wavering pitch stays one note until it settles somewhere new', (t) => {
  const hop = 256 / 22_050
  const pitches = [
    ...Array.from({ length: 20 }, () => 60),
    60.9,
    61,
    ...Array.from({ length: 20 }, () => 60.1),
    ...Array.from({ length: 20 }, () => 62),
  ]
  const frames = pitches.map((pitch, index) => ({
    time: index * hop,
    pitch,
    clarity: 0.9,
    level: 0.3,
  }))
  const notes = segmentNotes(frames, { hop })
  t.deepEqual(
    notes.map((note) => Math.round(note.pitch)),
    [60, 62]
  )
  t.true(Math.abs(notes[1]!.start - 42 * hop + hop / 2) < 0.001)
})

test('cancelling the microphone count-in stops its clicks and keeps no take', async (t) => {
  const band = new Band(RATE)
  band.song.metronome = false
  const directory = temporaryFolder('tband-mic-')
  const converter = new Converter(band, {
    recorder: {
      name: 'fake',
      command: process.execPath,
      args: [
        '-e',
        'setInterval(() => process.stdout.write(Buffer.alloc(4410)), 50)',
      ],
    },
    directory,
  })
  const clicks = () =>
    (
      band.engine as unknown as { queue: Array<{ event: { type: string } }> }
    ).queue.filter((entry) => entry.event.type === 'click').length
  converter.run()
  t.true(clicks() > 4)
  await delay(200)
  converter.run()
  await delay(800)
  t.is(clicks(), 0)
  t.is(converter.getState().status, 'Cancelled before recording started.')
  await converter.dispose()
})

test('a microphone take starts when the player hears the count-in end', async (t) => {
  const band = new Band(RATE)
  band.song.metronome = false
  // An output that plays everything 0.15 seconds after it is rendered.
  const latency = Math.round(0.15 * RATE)
  let heard: number | undefined
  band.output = {
    kind: 'stream',
    name: 'fake',
    latency: 0.15,
    heardFrame: () => heard ?? band.engine.frame - latency,
    playFrame: () => band.engine.frame,
    close() {},
  }
  band.engine.render(RATE)
  const directory = temporaryFolder('tband-mic-')
  const converter = new Converter(band, {
    recorder: {
      name: 'fake',
      command: process.execPath,
      args: [
        '-e',
        'setInterval(() => process.stdout.write(Buffer.alloc(4410)), 50)',
      ],
    },
    directory,
  })
  converter.run()
  const clicks = (
    band.engine as unknown as {
      queue: Array<{ frame: number; event: { type: string } }>
    }
  ).queue.filter((entry) => entry.event.type === 'click')
  // The fifth click is the first beat of the take.
  const first = clicks[4]!.frame
  try {
    heard = first - 1
    await delay(250)
    t.regex(converter.getState().status ?? '', /Get ready/v)
    heard = first
    await delay(250)
    t.regex(converter.getState().status ?? '', /Recording bar 1/v)
  } finally {
    // Enter stops the take early.
    converter.run()
    await delay(500)
    await converter.dispose()
  }
})

test('hits past eight bars are counted as left out, in plain words', (t) => {
  // At 120 BPM a bar is 2 seconds: hits at 0 s and 20 s set an 8 bar loop and
  // leave the second one out.
  const hit = (time: number) => ({
    time,
    index: 0,
    velocity: 1,
    pad: 'kick' as const,
    centroid: 0,
    low: 0,
    high: 0,
    decay: 0,
  })
  const placement = { startTick: 0, tempo: 120, loopTicks: 0, grid: 0 }
  const long = hitsToEvents([hit(0), hit(20), hit(21)], placement)
  t.is(long.dropped, 2)
  t.is(leftOut(long, 'hit'), 'Left out 2 hits past 8 bars.')

  const short = hitsToEvents([hit(0)], placement)
  t.is(short.loopTicks, 384)
  t.is(leftOut(short, 'hit'), '')
  t.is(leftOut({ ...short, dropped: 1 }, 'note'), 'Left out 1 note past 1 bar.')
})

test('a recording longer than the loop says how much went over it again', (t) => {
  const hit = (time: number) => ({
    time,
    index: 0,
    velocity: 1,
    pad: 'kick' as const,
    centroid: 0,
    low: 0,
    high: 0,
    decay: 0,
  })
  // At 120 BPM a bar is 2 seconds. A one-bar loop and three seconds of hits:
  // the one at 2.5 s lands on the loop again.
  const placement = { startTick: 0, tempo: 120, loopTicks: 384, grid: 0 }
  const long = hitsToEvents([hit(0), hit(1), hit(2.5)], placement)
  t.is(long.folded, 1)
  t.deepEqual(
    long.events.map((event) => event.tick),
    [0, 192, 96]
  )
  t.is(leftOut(long, 'hit'), "1 hit past the loop's 1 bar went round it again.")

  // Starting halfway through the loop and going round to its top is no fold.
  const halfway = hitsToEvents([hit(0), hit(1.5)], {
    ...placement,
    startTick: 192,
  })
  t.is(halfway.folded, 0)
  t.deepEqual(
    halfway.events.map((event) => event.tick),
    [192, 96]
  )
  t.is(leftOut(halfway, 'hit'), '')
})
