import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import module from 'node:module'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { hum, RATE } from './helpers.js'
import { parseMidi } from './midi-file.js'

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '../cli.js')

const run = (...flags: string[]) =>
  spawnSync(process.execPath, [cli, ...flags], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
  })

for (const [flag, value] of [
  ['--tempo', 'abc'],
  ['--tempo', '20'],
  ['--latency', '-1'],
  ['--mic-latency', 'abc'],
  ['--mic-latency', '3'],
  ['--passes', 'abc'],
  ['--passes', '0'],
  ['--passes', '1.5'],
  ['--scene', '0'],
  ['--scene', '9'],
  ['--output', 'bogus'],
  ['--view', 'mixer'],
  ['--key', 'H major'],
  ['--scale', 'blues'],
  ['--undo', '-1'],
  ['--quantize', '1/3'],
]) {
  test(`${flag} ${value} is refused with a clear message`, (t) => {
    const result = run('export', 'out.wav', flag!, value!)
    t.is(result.status, 1)
    t.regex(result.stderr, new RegExp(`^${flag} must be`, 'v'))
  })
}

test('export writes the scene picked with --scene', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-scenes-'))
  const hit = { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }
  const song = path.join(directory, 'two.json')
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'Two',
      scene: 1,
      scenes: [
        { loopTicks: 384, layers: [[{ events: [hit] }]] },
        { loopTicks: 384, layers: [] },
      ],
    })
  )
  const out = path.join(directory, 'out.mid')
  const playing = run('export', out, '--song', song)
  t.is(playing.status, 1)
  t.regex(playing.stderr, /^Scene 2 of Two has nothing recorded yet/v)
  t.is(run('export', out, '--song', song, '--scene', '1').status, 0)
  t.true(fs.existsSync(out))
  const missing = run('export', out, '--song', song, '--scene', '3')
  t.regex(missing.stderr, /^Two has 2 scenes; there's no scene 3/v)
  fs.rmSync(directory, { recursive: true })
})

test('export names its file after the song, and keeps a file already there', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-names-'))
  const hit = { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }
  const exported = (name: string) => {
    const song = path.join(directory, 'song.json')
    fs.writeFileSync(
      song,
      JSON.stringify({
        app: 'tband',
        version: 1,
        name,
        loopTicks: 384,
        tracks: [{ layers: [{ events: [hit] }] }],
      })
    )
    const result = spawnSync(
      process.execPath,
      [cli, 'export', '--song', song, '--passes', '1'],
      {
        cwd: directory,
        encoding: 'utf8',
        env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
      }
    )
    t.is(result.status, 0, result.stderr)
    return path.basename(
      / to (?<file>.+)\n$/v.exec(result.stdout)!.groups!['file']!
    )
  }

  t.is(exported('Night bus!'), 'night-bus.wav')
  t.is(exported('Night bus!'), 'night-bus-2.wav')
  const other = exported('夜のバス')
  t.regex(other, /^untitled-[\da-f]{8}\.wav$/v)
  t.not(exported('夜の歌'), other)
  t.true(fs.existsSync(path.join(directory, 'night-bus.wav')))
  t.true(fs.existsSync(path.join(directory, 'night-bus-2.wav')))
  fs.rmSync(directory, { recursive: true })
})

test('convert lists a note late in a beat in the sixteenth it falls in', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-late-'))
  const song = path.join(directory, 'late.json')
  // Tick 90 of a 96-tick beat: in its fourth sixteenth, near the next beat.
  const note = { tick: 90, length: 48, velocity: 0.8, notes: [60], cycle: -1 }
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'Late',
      loopTicks: 384,
      tracks: [
        { layers: [] },
        { layers: [] },
        { layers: [] },
        { layers: [{ events: [note] }] },
      ],
    })
  )
  const file = path.join(directory, 'late.mid')
  t.is(run('export', file, '--song', song).status, 0)
  const result = run('convert', file, '--track', 'lead', '--quantize', 'off')
  t.is(result.status, 0, result.stderr)
  t.regex(result.stdout, /^1\.1\.4 +C4 /mv)
  fs.rmSync(directory, { recursive: true })
})

test('export names a song that was never saved', (t) => {
  const result = run('export', 'out.wav', '--song', 'never-saved')
  t.is(result.status, 1)
  t.regex(result.stderr, /^There's no saved song called never-saved/v)
})

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin.js')

const runBin = (...flags: string[]) =>
  spawnSync(process.execPath, [bin, ...flags], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
  })

for (const flags of [[], ['--song', 'x'], ['--song', 'export'], ['-t=120']]) {
  test(`tband ${flags.join(' ')} without a terminal says it needs one`, (t) => {
    const result = runBin(...flags)
    t.is(result.status, 1)
    t.is(result.stderr, 'tband needs an interactive terminal\n')
  })
}

test('help, version and kits work without a terminal', (t) => {
  t.regex(runBin('--help').stdout, /Usage/v)
  t.is(runBin('--version').status, 0)
  const kits = runBin('kits')
  t.is(kits.status, 0)
  t.regex(kits.stdout, /drums:/v)
})

test('--help names every app --sync plays with, tBass too', (t) => {
  const help = runBin('--help').stdout
  const sync = help.slice(help.indexOf('--sync '), help.indexOf('--calibrate'))
  for (const app of ['tPiano', 'tDrums', 'tBand', 'tBass']) {
    t.true(sync.includes(app), `--sync names ${app}`)
  }
})

// Logs each time Ink or React is imported.
const watchImports = `data:text/javascript,${encodeURIComponent(
  "import {registerHooks} from 'node:module'; registerHooks({resolve(name, context, next) { if (name === 'ink' || name === 'react') process.stderr.write('imported ' + name + '\\n'); return next(name, context) }})"
)}`

// Module.registerHooks arrived in Node 22.15.
const hooksTest = 'registerHooks' in module ? test : test.skip

hooksTest('the commands start without loading Ink or React', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-lazy-'))
  const song = path.join(directory, 'one.json')
  const hit = { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'One',
      loopTicks: 384,
      tracks: [{ layers: [{ events: [hit] }] }],
    })
  )
  for (const words of [
    ['--help'],
    ['--version'],
    ['kits'],
    ['export', path.join(directory, 'one.mid'), '--song', song],
    ['convert', path.join(directory, 'one.mid'), '--track', 'drums'],
  ]) {
    const result = spawnSync(
      process.execPath,
      ['--import', watchImports, bin, ...words],
      {
        encoding: 'utf8',
        env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
      }
    )
    t.is(result.status, 0, `${words.join(' ')}: ${result.stderr}`)
    t.false(result.stderr.includes('imported'), words.join(' '))
  }
})

test('export and convert run without a terminal', (t) => {
  t.regex(
    runBin('export', 'out.wav', '--song', 'never-saved').stderr,
    /^There's no saved song/v
  )
  t.regex(runBin('convert').stderr, /^Name a WAV or MIDI file/v)
})

test('yes/no flags before a command leave the command to run without a terminal', (t) => {
  t.regex(
    runBin('--sync', 'export', 'out.wav', '--song', 'never-saved').stderr,
    /^There's no saved song/v
  )
  t.regex(runBin('--calibrate', 'convert').stderr, /^Name a WAV or MIDI file/v)
  const kits = runBin('--no-sync', 'kits')
  t.is(kits.status, 0)
  t.regex(kits.stdout, /drums:/v)
  // A value flag still takes the word after it.
  t.is(runBin('--song', 'kits').stderr, 'tband needs an interactive terminal\n')
})

test('a mistyped flag is refused', (t) => {
  const result = run('export', 'out.wav', '--tmepo', '100')
  t.not(result.status, 0)
  t.regex(result.stderr, /Unknown flag\s+--tmepo/v)
})

test('export refuses a file that isn’t .wav or .mid', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-ext-'))
  const song = path.join(directory, 'one.json')
  const hit = { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'One',
      loopTicks: 384,
      tracks: [{ layers: [{ events: [hit] }] }],
    })
  )
  const mp3 = path.join(directory, 'one.mp3')
  const refused = run('export', mp3, '--song', song)
  t.is(refused.status, 1)
  t.is(refused.stderr, 'Export writes a .wav or .mid file, not .mp3\n')
  t.false(fs.existsSync(mp3))
  t.regex(
    run('export', path.join(directory, 'one'), '--song', song).stderr,
    /add one to the name/v
  )
  t.is(run('export', path.join(directory, 'ONE.MID'), '--song', song).status, 0)
  t.true(fs.existsSync(path.join(directory, 'ONE.MID')))
  fs.rmSync(directory, { recursive: true })
})

test('--key on a saved song moves its notes, as the app does', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-key-'))
  const song = path.join(directory, 'bass.json')
  // C and Eb on bass, in C minor.
  const note = (tick: number, value: number) => ({
    tick,
    length: 90,
    velocity: 0.8,
    notes: [value],
    cycle: -1,
  })
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'Bass',
      key: { root: 0, mode: 'minor' },
      scenes: [
        {
          loopTicks: 384,
          layers: [[], [{ events: [note(0, 36), note(192, 39)] }]],
        },
      ],
    })
  )
  const out = path.join(directory, 'out.mid')
  t.is(run('export', out, '--song', song, '--key', 'D minor').status, 0)
  const notes = parseMidi(fs.readFileSync(out)).tracks.flatMap((track) =>
    track.notes.map((each) => each.note)
  )
  t.deepEqual(notes, [38, 41])
  fs.rmSync(directory, { recursive: true })
})

test('convert listens to a long WAV only as far as eight bars', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-long-'))
  const file = path.join(directory, 'long.wav')
  // 20 notes two beats apart at 192 BPM: ten bars, two past the longest
  // loop.
  const melody = Array.from({ length: 20 }, (_, index) =>
    index % 2 === 0 ? 60 : 67
  )
  fs.writeFileSync(file, encodeWav(hum(melody, 60 / 96), RATE, 1))
  const result = run('convert', file, '--track', 'lead', '--tempo', '192')
  t.is(result.status, 0, result.stderr)
  t.regex(result.stdout, /^16 notes in 8 bars at 192 BPM$/mv)
  t.regex(result.stdout, /^Left out the recording past 8 bars\.$/mv)
})
