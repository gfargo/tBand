import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import module from 'node:module'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { encodeMidi } from '@gfargo/tsoundkit/midi'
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
  ['--latency', '3'],
  ['--swing', '40'],
  ['--swing', '80'],
  ['--swing', 'abc'],
  ['--bars', '0'],
  ['--bars', '33'],
  ['--bars', '1.5'],
]) {
  test(`${flag} ${value} is refused with a clear message`, (t) => {
    const result = run('export', 'out.wav', flag!, value!)
    t.is(result.status, 1)
    t.regex(result.stderr, new RegExp(`^${flag} must be`, 'v'))
    // One wording with the other apps: no full stop at the end.
    t.false(result.stderr.trimEnd().endsWith('.'))
  })
}

test('a flag and its setting give the same reason', (t) => {
  t.is(
    run('export', 'out.wav', '--tempo', '20').stderr,
    '--tempo must be a number of beats per minute from 40 to 240\n'
  )
  t.is(
    run('export', 'out.wav', '--bars', '33').stderr,
    '--bars must be a whole number of bars from 1 to 32\n'
  )
  t.is(
    run('export', 'out.wav', '--passes', '0').stderr,
    '--passes must be a whole number from 1 to 64\n'
  )
  t.is(
    run('export', 'out.wav', '--mic-latency', '3').stderr,
    '--mic-latency must be a number of seconds from 0 to 2\n'
  )
})

test('convert --track with a track tBand lacks is refused', (t) => {
  const result = run('convert', 'take.wav', '--track', 'keys')
  t.is(result.status, 1)
  t.is(result.stderr, '--track must be one of: drums, bass, chords, lead\n')
})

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
  // Letters in any script stay in the name.
  t.is(exported('夜のバス'), '夜のバス.wav')
  const other = exported('🎸🎸')
  t.regex(other, /^untitled-[\da-f]{8}\.wav$/v)
  t.not(exported('🥁'), other)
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

test('a flag given twice exits 2 with one line, before the terminal is asked', (t) => {
  const result = runBin('-t', '1', '-t', '2')
  t.is(result.status, 2)
  t.is(result.stdout, '')
  t.is(result.stderr.trimEnd().split('\n').length, 1)
  t.regex(result.stderr, /--tempo/v)
})

test('an unknown flag exits 2 with one line, before the terminal is asked', (t) => {
  const result = runBin('--bogus')
  t.is(result.status, 2)
  t.is(result.stderr.trimEnd().split('\n').length, 1)
  t.regex(result.stderr, /--bogus/v)
})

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

test('--help has --no-fx, and --no-fx before a command still runs it', (t) => {
  t.regex(runBin('--help').stdout, /--no-fx\s+Don't send to tFx/v)
  const kits = runBin('--no-fx', 'kits')
  t.is(kits.status, 0)
  t.regex(kits.stdout, /drums:/v)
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

test('convert --bars listens to a long WAV as far as it says', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-bars-'))
  const file = path.join(directory, 'long.wav')
  // 20 notes two beats apart at 192 BPM: ten bars.
  const melody = Array.from({ length: 20 }, (_, index) =>
    index % 2 === 0 ? 60 : 67
  )
  fs.writeFileSync(file, encodeWav(hum(melody, 60 / 96), RATE, 1))
  const four = run('convert', file, '--tempo', '192', '--bars', '4')
  t.is(four.status, 0, four.stderr)
  t.regex(four.stdout, /^8 notes in 4 bars at 192 BPM$/mv)
  t.regex(four.stdout, /^Left out the recording past 4 bars\.$/mv)
  const all = run('convert', file, '--tempo', '192', '--bars', '12')
  t.is(all.status, 0, all.stderr)
  t.regex(all.stdout, /^20 notes in 10 bars at 192 BPM$/mv)
  t.notRegex(all.stdout, /Left out/v)
  fs.rmSync(directory, { recursive: true })
})

test('convert --bars cuts a long MIDI file short, and the setting does too', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-bars-mid-'))
  const file = path.join(directory, 'long.mid')
  // A note on the first beat of each of twelve bars.
  const notes = Array.from({ length: 12 }, (_, bar) => ({
    tick: bar * 4 * 96,
    note: 60,
    velocity: 100,
    duration: 48,
  }))
  fs.writeFileSync(
    file,
    encodeMidi([{ channel: 0, notes }], { tempo: 96, end: 12 * 4 * 96 })
  )
  const whole = run('convert', file, '--track', 'lead')
  t.regex(whole.stdout, /^12 notes in 12 bars at 96 BPM$/mv)
  const cut = run('convert', file, '--track', 'lead', '--bars', '5')
  t.is(cut.status, 0, cut.stderr)
  t.regex(cut.stdout, /^5 notes in 5 bars at 96 BPM$/mv)
  t.regex(cut.stdout, /^Left out 7 notes past 5 bars\.$/mv)
  const config = path.join(directory, 'config')
  fs.mkdirSync(path.join(config, 'tband'), { recursive: true })
  fs.writeFileSync(
    path.join(config, 'tband', 'settings.json'),
    JSON.stringify({ convertBars: 3 })
  )
  const fromFile = spawnSync(
    process.execPath,
    [cli, 'convert', file, '--track', 'lead'],
    { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config } }
  )
  t.regex(fromFile.stdout, /^3 notes in 3 bars at 96 BPM$/mv)
  fs.rmSync(directory, { recursive: true })
})

test('--help names the new settings and flags', (t) => {
  const help = run('--help').stdout
  for (const word of [
    '--swing',
    '--bars',
    'swing',
    'drumsKit',
    'convertBars',
    'layout (qwerty, qwertz, azerty, dvorak)',
    "theme (auto, dark, light; auto reads the terminal's background)",
  ]) {
    t.true(help.includes(word), `--help names ${word}`)
  }
})

/**
Run tband export on a one-hit song from an empty folder, with the settings
file holding `settings` when given.
*/
const exportFrom = (
  settings: Record<string, unknown> | undefined,
  ...names: string[]
) => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-folder-'))
  const root = fs.realpathSync(made)
  const cwd = path.join(root, 'cwd')
  const config = path.join(root, 'config')
  fs.mkdirSync(cwd)
  if (settings !== undefined) {
    fs.mkdirSync(path.join(config, 'tband'), { recursive: true })
    fs.writeFileSync(
      path.join(config, 'tband', 'settings.json'),
      JSON.stringify(settings)
    )
  }

  const song = path.join(root, 'song.json')
  const hit = { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }
  fs.writeFileSync(
    song,
    JSON.stringify({
      app: 'tband',
      version: 1,
      name: 'Folder song',
      loopTicks: 384,
      tracks: [{ layers: [{ events: [hit] }] }],
    })
  )
  const result = spawnSync(
    process.execPath,
    [cli, 'export', ...names, '--song', song, '--passes', '1'],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, XDG_CONFIG_HOME: config },
    }
  )
  return { root, cwd, result }
}

test('export with no file saves in the exportFolder, made if missing', (t) => {
  const folder = path.join(
    os.tmpdir(),
    `tband-exports-${process.pid}`,
    'a',
    'b'
  )
  const { cwd, result } = exportFrom({ exportFolder: folder })
  t.is(result.status, 0, result.stderr)
  t.deepEqual(fs.readdirSync(folder), ['folder-song.wav'])
  t.deepEqual(fs.readdirSync(cwd), [])
  fs.rmSync(path.join(os.tmpdir(), `tband-exports-${process.pid}`), {
    recursive: true,
  })
})

test('export with a file saves where it names, not in the exportFolder', (t) => {
  const folder = path.join(os.tmpdir(), `tband-unused-${process.pid}`)
  const { root, cwd, result } = exportFrom({ exportFolder: folder }, 'mine.wav')
  t.is(result.status, 0, result.stderr)
  t.deepEqual(fs.readdirSync(cwd), ['mine.wav'])
  t.false(fs.existsSync(folder))
  const target = path.join(root, 'elsewhere.mid')
  const named = exportFrom({ exportFolder: folder }, target)
  t.is(named.result.status, 0, named.result.stderr)
  t.true(fs.existsSync(target))
})

test('export with no file and no exportFolder saves in the current folder', (t) => {
  const { cwd, result } = exportFrom(undefined)
  t.is(result.status, 0, result.stderr)
  t.deepEqual(fs.readdirSync(cwd), ['folder-song.wav'])
})
