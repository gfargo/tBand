import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { temporaryFolder } from '@gfargo/tsoundkit/testing'
import {
  flagName,
  keepSettings,
  keptBroken,
  readSettings,
  settingProblem,
  settingsFile,
  startingSounds,
} from '../settings.js'
import { configDirectory, legacyConfigDirectory } from '../song/song.js'
import { hum } from './helpers.js'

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
  const home = temporaryFolder('tband-')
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
  const home = temporaryFolder('tband-')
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
  const home = temporaryFolder('tband-')
  const place = { environment: {}, platform: 'darwin' as const, home }
  fs.mkdirSync(legacyConfigDirectory(place), { recursive: true })
  t.is(
    configDirectory(place),
    path.join(home, 'Library', 'Application Support', 'tband')
  )
})

test('settings are read and checked', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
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
  // The file's `player` is warned about, as tBand has none (tSoundKit #132).
  t.deepEqual(problems, [
    `"player" in ${file} has no effect in tBand, so it was skipped`,
  ])
  // Only what tBand reads; the rest of the file is left alone.
  t.deepEqual(values, {
    output: 'none',
    latency: 0.08,
    micLatency: 0.05,
    tempo: 92,
    key: 'F# minor',
    scale: 'diatonic',
    undo: 20,
    theme: 'dark',
  })
})

test('a setting that cannot be used is skipped, and the rest still count', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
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
      '"output" in FILE must be one of: pacat, aplay, sox, ffplay, none, so it was skipped',
      '"stream" in FILE has an unclosed " quote, so it was skipped',
      '"latency" in FILE must be a number, so it was skipped',
      '"tempo" in FILE must be a number of beats per minute from 40 to 240, so it was skipped',
      '"key" in FILE must be a key such as "C minor" or "Bb major", a scale such as "D celtic", or an instrument such as "C harmonica", so it was skipped',
      '"scale" in FILE must be one of: pentatonic, diatonic, chromatic, so it was skipped',
      '"undo" in FILE must be a whole number from 0 to 1000, so it was skipped',
    ]
  )
})

test('volumes and the export folder are read and checked', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  const folder = path.join(os.tmpdir(), 'tband-exports')
  write(file, { volume: 0.5, clickVolume: 0, exportFolder: folder })
  t.deepEqual(readSettings(file, 'linux'), {
    values: { volume: 0.5, clickVolume: 0, exportFolder: folder },
    problems: [],
  })
  write(file, { volume: 1.5, clickVolume: -1, exportFolder: ' ' })
  const { values, problems } = readSettings(file, 'linux')
  t.deepEqual(values, {})
  t.deepEqual(
    problems.map((problem) => problem.replace(file, 'FILE')),
    [
      '"volume" in FILE must be a number from 0 to 1, so it was skipped',
      '"clickVolume" in FILE must be a number from 0 to 1, so it was skipped',
      '"exportFolder" in FILE is empty, so it was skipped',
    ]
  )
  // ~ and a path relative to the settings file are taken, as in every app.
  write(file, { exportFolder: '~/Music' })
  t.is(
    readSettings(file, 'linux').values.exportFolder,
    path.join(os.homedir(), 'Music')
  )
  write(file, { exportFolder: 'exports' })
  t.is(
    readSettings(file, 'linux').values.exportFolder,
    path.join(path.dirname(file), 'exports')
  )
})

test('the frame rate is read and checked', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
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

const skipped = (file: string, settings: Record<string, unknown>) => {
  write(file, settings)
  const { values, problems } = readSettings(file, 'linux')
  return {
    values,
    problems: problems.map((problem) => problem.replace(file, 'FILE')),
  }
}

test('swing is read and checked, 50 to 75', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  for (const swing of [50, 54.5, 66, 75]) {
    t.deepEqual(skipped(file, { swing }), { values: { swing }, problems: [] })
  }

  for (const swing of [49, 76, 0, 100]) {
    t.deepEqual(skipped(file, { swing }), {
      values: {},
      problems: [
        '"swing" in FILE must be a number from 50 to 75, so it was skipped',
      ],
    })
  }

  t.deepEqual(skipped(file, { swing: 'lots' }).problems, [
    '"swing" in FILE must be a number, so it was skipped',
  ])
})

test('the kits a new song starts with are read and checked', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  const kits = {
    drumsKit: 'Dusty',
    bassKit: 'acid squelch',
    chordsKit: 'Organ',
    leadKit: 'Chip',
  }
  const read = skipped(file, kits)
  t.deepEqual(read, { values: kits, problems: [] })
  t.deepEqual(
    startingSounds(read.values).map((sound) => sound?.name),
    ['Dusty', 'Acid Squelch', 'Organ', 'Chip']
  )
  // A track with no kit setting keeps its first sound.
  t.deepEqual(
    startingSounds({ bassKit: 'Wood' }).map((sound) => sound?.name),
    [undefined, 'Wood', undefined, undefined]
  )
  const wrong = skipped(file, { drumsKit: 'Round Sub', leadKit: 'Kazoo' })
  t.deepEqual(wrong.values, {})
  t.deepEqual(wrong.problems, [
    '"drumsKit" in FILE must be one of: Circuit, Studio, Dusty, Boom, Brush, Clank, Chip, Hand, or a kit of your own (tband kits lists them), so it was skipped',
    '"leadKit" in FILE must be one of: Soft Square, Saw Lead, Whistle, Sync Sweep, Flute-ish, Chip, Mono Glide, Pluck Arp, or a kit of your own (tband kits lists them), so it was skipped',
  ])
})

test('a kit setting can name a kit of your own', (t) => {
  const config = temporaryFolder('tband-')
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    write(path.join(config, 'tband', 'kits', 'bass', 'deep.json'), {
      app: 'tband',
      kind: 'bass',
      name: 'Deep',
      description: 'Mine',
    })
    t.is(settingProblem('bassKit', 'deep'), undefined)
    t.is(startingSounds({ bassKit: 'Deep' })[1]?.name, 'Deep')
    t.regex(settingProblem('chordsKit', 'Deep')!, /^must be one of: /v)
  } finally {
    if (before === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = before
    }
  }
})

test('the convert length is read and checked, 1 to 32 whole bars', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  for (const convertBars of [1, 8, 16, 32]) {
    t.deepEqual(skipped(file, { convertBars }), {
      values: { convertBars },
      problems: [],
    })
  }

  for (const convertBars of [0, 33, 2.5, -4]) {
    t.deepEqual(skipped(file, { convertBars }), {
      values: {},
      problems: [
        '"convertBars" in FILE must be a whole number of bars from 1 to 32, so it was skipped',
      ],
    })
  }

  t.is(flagName('convertBars'), 'bars')
  t.is(flagName('micLatency'), 'mic-latency')
})

test('the keyboard layout and the theme are read and checked', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  for (const layout of ['qwerty', 'qwertz', 'azerty', 'dvorak']) {
    for (const theme of ['auto', 'dark', 'light']) {
      t.deepEqual(skipped(file, { layout, theme }), {
        values: { layout, theme },
        problems: [],
      })
    }
  }

  t.deepEqual(skipped(file, { layout: 'colemak', theme: 'solarized' }), {
    values: {},
    problems: [
      '"layout" in FILE must be one of: qwerty, qwertz, azerty, dvorak, so it was skipped',
      '"theme" in FILE must be one of: auto, dark, light, so it was skipped',
    ],
  })
  // Names are as written: "QWERTZ" is not one.
  t.is(skipped(file, { layout: 'QWERTZ' }).problems.length, 1)
})

test('latency and the commands are checked as every tSoundKit app checks them', (t) => {
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  t.deepEqual(
    skipped(file, { latency: 2.5, micLatency: -0.1, mic: ' ' }).problems,
    [
      '"latency" in FILE must be a number of seconds from 0 to 2, so it was skipped',
      '"micLatency" in FILE must be a number of seconds from 0 to 2, so it was skipped',
      '"mic" in FILE is empty, so it was skipped',
    ]
  )
  t.deepEqual(skipped(file, { latency: 2, micLatency: 0 }).values, {
    latency: 2,
    micLatency: 0,
  })
})

test('a broken or missing settings file reads as no settings', (t) => {
  const directory = temporaryFolder('tband-')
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

test('the broken file is named by what it was, however the copy is numbered', (t) => {
  t.is(
    keptBroken('/c/tband/settings.broken-20261218-093005.json'),
    'Kept the broken settings.json as settings.broken-20261218-093005.json'
  )
  t.is(
    keptBroken('/c/tband/settings.broken-20261218-093005-2.json'),
    'Kept the broken settings.json as settings.broken-20261218-093005-2.json'
  )
})

test('a setting kept in a broken file keeps a copy of it and says where', (t) => {
  const directory = temporaryFolder('tband-')
  const file = path.join(directory, 'settings.json')
  write(file, '{"tempo": 90, "latency": 0.08,}')
  const backup = keepSettings({ quantize: '1/32' }, file)
  t.regex(backup!, /settings\.broken-\d{8}-\d{6}\.json$/v)
  t.is(path.dirname(backup!), directory)
  t.is(
    keptBroken(backup!),
    `Kept the broken settings.json as ${path.basename(backup!)}`
  )
  t.is(fs.readFileSync(backup!, 'utf8'), '{"tempo": 90, "latency": 0.08,}')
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
  const config = temporaryFolder('tband-')
  write(path.join(config, 'tband', 'settings.json'), { tempo: 90 })
  const wav = path.join(config, 'take.wav')
  fs.writeFileSync(wav, encodeWav(hum([60, 62], 0.5, 22_050), 22_050, 1))
  t.regex(run(config, 'convert', wav).stdout, /at 90 BPM/v)
  t.regex(run(config, 'convert', wav, '--tempo', '100').stdout, /at 100 BPM/v)
})

test('a problem in the settings file is said, and the command still runs', (t) => {
  const config = temporaryFolder('tband-')
  const file = path.join(config, 'tband', 'settings.json')
  write(file, { tempo: 'fast' })
  const result = run(config, 'kits')
  t.is(result.status, 0)
  t.regex(result.stdout, /drums:/v)
  t.is(
    result.stderr,
    `"tempo" in ${file} must be a number, so it was skipped\n`
  )
})

test('a grid in the settings file is checked, and 16th reads as 1/16', (t) => {
  const config = temporaryFolder('tband-')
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
  const config = temporaryFolder('tband-')
  t.true(
    run(config, '--help').stdout.includes(
      path.join(config, 'tband', 'settings.json')
    )
  )
})

test('the roll setting takes below, beside or off', (t) => {
  t.is(settingProblem('roll', 'below'), undefined)
  t.is(settingProblem('roll', 'off'), undefined)
  t.regex(settingProblem('roll', 'left') ?? '', /must be one of/v)
})
