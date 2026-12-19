import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { Band } from '../band/band.js'
import { writeKit } from '../convert/kit.js'
import { cloneSound, TRACK_KINDS, type Sound } from '../engine/patch.js'
import { BAR_TICKS, parseSong, serializeSong } from '../song/song.js'
import { drumSounds, loadDrumFolder } from '../sounds/drums.js'
import { LIBRARY } from '../sounds/library.js'
import { sanitizeSound } from '../sounds/sanitize.js'
import { addSampleKit, loadUserKits, soundsFor } from '../sounds/user-kits.js'
import { kitName } from '../ui/tracks.js'
import { RATE } from './helpers.js'

test('every library sound passes the check unchanged', (t) => {
  for (const kind of TRACK_KINDS) {
    for (const sound of LIBRARY[kind]) {
      t.deepEqual(
        sanitizeSound(structuredClone(sound), sound),
        sound,
        sound.name
      )
    }
  }
})

/**
A song whose lead sound has values that can't be used, and a bar of lead
notes.
*/
const brokenSong = () => {
  const song = JSON.parse(serializeSong(parseSong('{"app":"tband"}'))) as {
    tracks: Array<{ sound: Record<string, unknown> }>
    scenes?: Array<{ loopTicks: number; layers: unknown[][] }>
  }
  const lead = song.tracks[3]!.sound
  const synth = lead['synth'] as Record<string, unknown>
  Object.assign(lead, {
    volume: 'loud',
    lfo1: null,
    lfo2: { wave: 'wobble', rate: -3, sync: '1/3' },
    matrix: [null, { source: 'lfo1', destination: 'pitch', amount: 9 }, 4],
    effects: { drive: 'lots', filterCutoff: 1e9, delayTime: 7 },
  })
  Object.assign(synth, {
    osc1: 5,
    cutoff: 'bright',
    ampEnv: { attack: -1, decay: null },
    mono: 'yes',
  })
  song.scenes = [
    {
      loopTicks: BAR_TICKS,
      layers: [
        [],
        [],
        [],
        [
          {
            events: [
              { tick: 0, length: 300, velocity: 0.9, notes: [72], cycle: -1 },
            ],
          },
        ],
      ],
    },
  ]
  return JSON.stringify(song)
}

test('values in a song that can’t be used come from the library sound', (t) => {
  const song = parseSong(brokenSong())
  const lead = song.tracks[3]!.sound
  const base = LIBRARY.lead.find((sound) => sound.name === lead.name)!
  t.is(lead.volume, base.volume)
  t.deepEqual(lead.lfo1, base.lfo1)
  t.is(lead.lfo2.wave, base.lfo2.wave)
  t.is(lead.lfo2.rate, 0.05)
  t.is(lead.lfo2.sync, base.lfo2.sync)
  t.deepEqual(lead.matrix, [
    { source: 'lfo1', destination: 'pitch', amount: 1 },
  ])
  t.is(lead.effects.drive, base.effects.drive)
  t.is(lead.effects.filterCutoff, 20_000)
  t.is(lead.effects.delayTime, base.effects.delayTime)
  t.deepEqual(lead.synth!.osc1, base.synth!.osc1)
  t.is(lead.synth!.cutoff, base.synth!.cutoff)
  t.is(lead.synth!.ampEnv.attack, 0.001)
  t.is(lead.synth!.ampEnv.decay, base.synth!.ampEnv.decay)
  t.is(lead.synth!.mono, base.synth!.mono)
})

test('a song with a bad value still plays', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-sound-'))
  const file = path.join(directory, 'broken.json')
  fs.writeFileSync(file, brokenSong())
  const band = new Band(RATE)
  band.load(file)
  band.looper.play()
  let loudest = 0
  for (let block = 0; block < 50; block++) {
    for (const sample of band.engine.render(441)) {
      t.true(Number.isFinite(sample))
      loudest = Math.max(loudest, Math.abs(sample))
    }
  }

  t.true(loudest > 0.01)
  fs.rmSync(directory, { recursive: true })
})

test('a saved kit with bad values loads with the library’s', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-kits-'))
  const previous = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = home
  try {
    const directory = path.join(home, 'tband', 'kits', 'bass')
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(
      path.join(directory, 'mine.json'),
      JSON.stringify({
        app: 'tband',
        kind: 'bass',
        name: 'Mine',
        volume: null,
        lfo1: null,
        effects: 'none',
      })
    )
    const [kit] = loadUserKits('bass')
    const base = LIBRARY.bass[0]!
    t.is(kit?.name, 'Mine')
    t.true(kit?.user)
    t.is(kit?.volume, base.volume)
    t.deepEqual(kit?.lfo1, base.lfo1)
    t.deepEqual(kit?.effects, base.effects)
  } finally {
    if (previous === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = previous
    }

    fs.rmSync(home, { recursive: true })
  }
})

/**
A folder with a kick.wav in it, for a --samples kit.
*/
const sampleFolder = (): string => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-samples-'))
  const kick = Float32Array.from({ length: 2000 }, (_, index) =>
    Math.sin(index / 9)
  )
  writeKit({ samples: { kick }, pads: [] }, directory, RATE)
  return directory
}

const sampleKit = (directory: string, name: string): Sound => ({
  ...cloneSound(LIBRARY.drums[0]!),
  name,
  drumKit: name,
  samples: directory,
  description: `Your samples from ${directory}`,
  pads: {},
})

test('a --samples kit stays in the kit list', (t) => {
  const directory = sampleFolder()
  loadDrumFolder(directory, 'Listed kit')
  const kit = sampleKit(directory, 'Listed kit')
  addSampleKit(kit)
  const band = new Band(RATE)
  band.setSound(kit)
  band.stepSound(1)
  t.not(band.song.tracks[0]!.sound.name, 'Listed kit')
  band.stepSound(-1)
  t.is(band.song.tracks[0]!.sound.name, 'Listed kit')
  t.is(band.song.tracks[0]!.sound.samples, directory)
  fs.rmSync(directory, { recursive: true })
})

test('a song made with --samples plays its own kit when opened again', (t) => {
  const directory = sampleFolder()
  const band = new Band(RATE)
  band.song.tracks[0]!.sound = sampleKit(directory, 'Reopened kit')
  const file = path.join(directory, 'song.json')
  fs.writeFileSync(file, serializeSong(band.song))

  const again = new Band(RATE)
  again.load(file)
  t.is(again.message, `Loaded ${band.song.name}`)
  const { sound } = again.song.tracks[0]!
  t.is(sound.samples, directory)
  const tweak = { tune: 0, decay: 1, level: 1, pan: 0 }
  t.not(
    drumSounds('Reopened kit', 'kick', tweak),
    drumSounds('Circuit', 'kick', tweak)
  )
  t.true(soundsFor('drums').some((kit) => kit.name === 'Reopened kit'))

  // With the folder gone, the song says so.
  fs.rmSync(directory, { recursive: true })
  fs.mkdirSync(directory)
  fs.writeFileSync(
    file,
    serializeSong({
      ...band.song,
      tracks: [
        { ...band.song.tracks[0]!, sound: sampleKit('/no/such/kit', 'Gone') },
        ...band.song.tracks.slice(1),
      ],
    })
  )
  again.load(file)
  t.regex(
    again.message ?? '',
    /can't find its drum samples in \/no\/such\/kit/v
  )
  fs.rmSync(directory, { recursive: true })
})

test('a --samples file too long or not a WAV is skipped with a reason', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-samples-'))
  try {
    // 21 seconds at 8 kHz: past the 20 a one-shot may last.
    fs.writeFileSync(
      path.join(directory, 'kick.wav'),
      encodeWav(new Float32Array(21 * 8000), 8000)
    )
    fs.writeFileSync(path.join(directory, 'snare.wav'), 'not a wav file')
    fs.writeFileSync(
      path.join(directory, 'hat.wav'),
      encodeWav(new Float32Array(800).fill(0.5), 8000)
    )
    const loaded = loadDrumFolder(directory, 'Checked kit')
    t.deepEqual(loaded.found, ['closedHat'])
    t.is(loaded.problems.length, 2)
    t.true(loaded.problems.includes('kick.wav: longer than 20 seconds'))
    t.regex(
      loaded.problems.find((problem) => problem.startsWith('snare.wav: '))!,
      /^snare\.wav: \S/v
    )
  } finally {
    fs.rmSync(directory, { recursive: true })
  }
})

test(', and . leave an edited sound at once, say so, and Ctrl+Y brings it back', (t) => {
  const band = new Band(RATE)
  band.selectTrack(1)
  const { name } = band.trackState.sound
  t.false(band.isEdited())
  band.trackState.sound.volume /= 2
  band.soundEdited()
  t.true(band.isEdited())
  t.is(band.soundName(), `${name}*`)
  const { volume } = band.trackState.sound
  band.stepSound(1)
  t.not(band.trackState.sound.name, name)
  t.false(band.isEdited())
  t.regex(
    band.message ?? '',
    new RegExp(
      String.raw`in place of your edited ${name} \(Ctrl\+Y brings it back\)`,
      'v'
    )
  )
  band.bringBack()
  t.is(band.trackState.sound.name, name)
  t.is(band.trackState.sound.volume, volume)
  t.true(band.isEdited())
  t.is(band.message, `Bass: your edited ${name} is back`)
  // An unedited sound steps on as before, with nothing to bring back.
  band.selectTrack(2)
  band.stepSound(1)
  t.notRegex(band.message ?? '', /edited/v)
})

test('a kit name is cut by the cells it takes, keeping the edited mark', (t) => {
  const named = (name: string, edited: boolean) => ({
    soundName: () => (edited ? `${name}*` : name),
    isEdited: () => edited,
  })
  t.is(kitName(named('東京ドラムキット', false), 0), '東京ドラム…')
  t.is(kitName(named('Round Sub', true), 0), 'Round Sub*')
  t.is(kitName(named('A very long kit name', true), 0), 'A very lon…*')
})

test('the drum pads and kits come from tSoundKit, under the old import paths', async (t) => {
  const { PADS } = await import('../drums/pads.js')
  const { KITS, findKit } = await import('../drums/kits.js')
  // The kick is BD in every tSoundKit app (it was KK here).
  t.is(PADS[0]?.short, 'BD')
  t.is(PADS.length, 12)
  t.deepEqual(
    KITS.map((kit) => kit.name),
    ['Circuit', 'Studio', 'Dusty', 'Boom', 'Brush', 'Clank', 'Chip', 'Hand']
  )
  t.is(findKit('hand')?.name, 'Hand')
})
