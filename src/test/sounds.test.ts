import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { Band } from '../band/band.js'
import { TRACK_KINDS } from '../engine/patch.js'
import { BAR_TICKS, parseSong, serializeSong } from '../song/song.js'
import { LIBRARY } from '../sounds/library.js'
import { sanitizeSound } from '../sounds/sanitize.js'
import { loadUserKits } from '../sounds/user-kits.js'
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
