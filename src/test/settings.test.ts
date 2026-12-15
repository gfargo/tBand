import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import {
  keepSettings,
  keptBroken,
  readSettings,
  settingsFile,
} from '../settings.js'
import { configDirectory, legacyConfigDirectory } from '../song/song.js'
import { hum } from './helpers.js'

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))

const write = (file: string, content: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    typeof content === 'string' ? content : JSON.stringify(content)
  )
}

test('the config folder follows XDG_CONFIG_HOME on every platform', (t) => {
  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    t.is(
      configDirectory({
        environment: { XDG_CONFIG_HOME: '/x/config' },
        platform,
        home: '/home/me',
      }).replaceAll('\\', '/'),
      '/x/config/tband'
    )
  }
})

test("the config folder is the platform's own", (t) => {
  const home = temporary()
  t.is(
    configDirectory({ environment: {}, platform: 'linux', home }),
    path.join(home, '.config', 'tband')
  )
  t.is(
    configDirectory({ environment: {}, platform: 'darwin', home }),
    path.join(home, 'Library', 'Application Support', 'tband')
  )
  t.is(
    settingsFile({ environment: {}, platform: 'darwin', home }),
    path.join(home, 'Library', 'Application Support', 'tband', 'settings.json')
  )
})

test('songs saved in the old folder on macOS stay where they are', (t) => {
  const home = temporary()
  const place = { environment: {}, platform: 'darwin' as const, home }
  const old = legacyConfigDirectory(place)
  t.is(old, path.join(home, '.config', 'tband'))
  write(path.join(old, 'songs', 'night.json'), '{}')
  // Nothing in the new folder yet: keep using the old one, settings too.
  t.is(configDirectory(place), old)
  t.is(settingsFile(place), path.join(old, 'settings.json'))
  t.true(fs.existsSync(path.join(old, 'songs', 'night.json')))
  // Once the new folder holds something, it is the one used.
  const current = path.join(home, 'Library', 'Application Support', 'tband')
  write(path.join(current, 'settings.json'), {})
  t.is(configDirectory(place), current)
  // The old files are never touched.
  t.true(fs.existsSync(path.join(old, 'songs', 'night.json')))
})

test('an empty old folder is no reason to use it', (t) => {
  const home = temporary()
  const place = { environment: {}, platform: 'darwin' as const, home }
  fs.mkdirSync(legacyConfigDirectory(place), { recursive: true })
  t.is(
    configDirectory(place),
    path.join(home, 'Library', 'Application Support', 'tband')
  )
})

test('settings are read and checked', (t) => {
  const file = path.join(temporary(), 'settings.json')
  write(file, {
    output: 'none',
    latency: 0.08,
    micLatency: 0.05,
    tempo: 92,
    key: 'F# minor',
    scale: 'diatonic',
    undo: 20,
    player: 'afplay',
    theme: 'dark',
  })
  const { values, problems } = readSettings(file, 'linux')
  t.deepEqual(problems, [])
  // Only what tBand reads; the rest of the file is left alone.
  t.deepEqual(values, {
    output: 'none',
    latency: 0.08,
    micLatency: 0.05,
    tempo: 92,
    key: 'F# minor',
    scale: 'diatonic',
    undo: 20,
  })
})

test('a setting that cannot be used is skipped, and the rest still count', (t) => {
  const file = path.join(temporary(), 'settings.json')
  write(file, {
    tempo: 400,
    key: 'H major',
    scale: 'blues',
    latency: 'slow',
    output: 'winamp',
    undo: 1.5,
    stream: 'pacat "--raw',
    mic: 'parec',
  })
  const { values, problems } = readSettings(file, 'linux')
  t.deepEqual(values, { mic: 'parec' })
  t.deepEqual(
    problems.map((problem) => problem.replace(file, 'FILE')),
    [
      '"latency" in FILE should be a number, so it was skipped',
      '"output" in FILE must be one of: pacat, aplay, sox, ffplay, none, so it was skipped',
      '"stream" in FILE has an unclosed " quote, so it was skipped',
      '"tempo" in FILE must be a number from 40 to 240, so it was skipped',
      '"key" in FILE must be a key such as "C minor", "F#" or "Bb major", so it was skipped',
      '"scale" in FILE must be one of: pentatonic, diatonic, chromatic, so it was skipped',
      '"undo" in FILE must be a whole number from 0 to 1000, so it was skipped',
    ]
  )
})

test('volumes and the export folder are read and checked', (t) => {
  const file = path.join(temporary(), 'settings.json')
  const folder = path.join(os.tmpdir(), 'tband-exports')
  write(file, { volume: 0.5, clickVolume: 0, exportFolder: folder })
  t.deepEqual(readSettings(file, 'linux'), {
    values: { volume: 0.5, clickVolume: 0, exportFolder: folder },
    problems: [],
  })
  write(file, { volume: 1.5, clickVolume: -1, exportFolder: 'exports' })
  const { values, problems } = readSettings(file, 'linux')
  t.deepEqual(values, {})
  t.deepEqual(
    problems.map((problem) => problem.replace(file, 'FILE')),
    [
      '"volume" in FILE must be a number from 0 to 1, so it was skipped',
      '"clickVolume" in FILE must be a number from 0 to 1, so it was skipped',
      '"exportFolder" in FILE must be a full path, starting from the top of the disk, so it was skipped',
    ]
  )
})

test('the frame rate is read and checked', (t) => {
  const file = path.join(temporary(), 'settings.json')
  for (const frameRate of [5, 12.5, 25, 60]) {
    write(file, { frameRate })
    t.deepEqual(readSettings(file, 'linux'), {
      values: { frameRate },
      problems: [],
    })
  }

  for (const frameRate of [0, 4, 61, -25]) {
    write(file, { frameRate })
    const { values, problems } = readSettings(file, 'linux')
    t.deepEqual(values, {})
    t.deepEqual(
      problems.map((problem) => problem.replace(file, 'FILE')),
      ['"frameRate" in FILE must be a number from 5 to 60, so it was skipped']
    )
  }
})

test('a broken or missing settings file reads as no settings', (t) => {
  const directory = temporary()
  t.deepEqual(readSettings(path.join(directory, 'none.json')), {
    values: {},
    problems: [],
  })
  const broken = path.join(directory, 'settings.json')
  write(broken, '{ tempo: ')
  const read = readSettings(broken)
  t.deepEqual(read.values, {})
  t.deepEqual(read.problems, [`${broken} isn't valid JSON, so it was skipped`])
})

test('a setting kept in a broken file keeps a copy of it and says where', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'settings.json')
  write(file, '{"tempo": 90, "latency": 0.08,}')
  const backup = keepSettings({ quantize: '1/32' }, file)
  t.is(backup, `${file}.bak`)
  t.is(
    keptBroken(backup!),
    'Kept the broken settings.json as settings.json.bak'
  )
  t.is(
    fs.readFileSync(`${file}.bak`, 'utf8'),
    '{"tempo": 90, "latency": 0.08,}'
  )
  t.deepEqual(readSettings(file).values, { quantize: '1/32' })
  // A file that reads fine is changed in place, with nothing to say.
  t.is(keepSettings({ quantize: '1/16' }, file), undefined)
  t.deepEqual(readSettings(file).values, { quantize: '1/16' })
})

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '../cli.js')

const run = (config: string, ...words: string[]) =>
  spawnSync(process.execPath, [cli, ...words], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: config },
  })

test('a new song starts at the tempo in the settings file, and a flag wins', (t) => {
  const config = temporary()
  write(path.join(config, 'tband', 'settings.json'), { tempo: 90 })
  const wav = path.join(config, 'take.wav')
  fs.writeFileSync(wav, encodeWav(hum([60, 62], 0.5, 22_050), 22_050, 1))
  t.regex(run(config, 'convert', wav).stdout, /at 90 BPM/v)
  t.regex(run(config, 'convert', wav, '--tempo', '100').stdout, /at 100 BPM/v)
})

test('a problem in the settings file is said, and the command still runs', (t) => {
  const config = temporary()
  const file = path.join(config, 'tband', 'settings.json')
  write(file, { tempo: 'fast' })
  const result = run(config, 'kits')
  t.is(result.status, 0)
  t.regex(result.stdout, /drums:/v)
  t.is(
    result.stderr,
    `"tempo" in ${file} should be a number, so it was skipped\n`
  )
})

test('a grid in the settings file is checked, and 16th reads as 1/16', (t) => {
  const config = temporary()
  const file = path.join(config, 'tband', 'settings.json')
  write(file, { quantize: 'triplet' })
  const result = run(config, 'kits')
  t.is(result.status, 0)
  t.is(
    result.stderr,
    `"quantize" in ${file} must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped\n`
  )
  write(file, { quantize: '16th' })
  t.is(run(config, 'kits').stderr, '')
})

test('the help names the settings file', (t) => {
  const config = temporary()
  t.true(
    run(config, '--help').stdout.includes(
      path.join(config, 'tband', 'settings.json')
    )
  )
})
