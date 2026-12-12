import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { Band } from '../band/band.js'
import { keyLabels, playForKey } from '../band/layout.js'
import { songToMidi } from '../song/export.js'
import {
  BAR_TICKS,
  jamName,
  newSong,
  parseSong,
  saveSong,
  loadSong,
  serializeSong,
  songFile,
  type Song,
} from '../song/song.js'
import { SONG_ITEMS } from '../ui/song-items.js'

const cMinor = {
  key: { root: 0, mode: 'minor' as const },
  scale: 'pentatonic' as const,
  octave: 0,
}

const recorded = (): Song => {
  const song = newSong()
  song.loopTicks = BAR_TICKS
  song.tracks[0]!.layers = [
    {
      events: [
        { tick: 0, length: 0, velocity: 1, pad: 'kick', cycle: 3 },
        { tick: 192, length: 0, velocity: 0.8, pad: 'snare', cycle: 3 },
      ],
    },
  ]
  song.tracks[1]!.layers = [
    { events: [{ tick: 0, length: 96, velocity: 0.9, notes: [36], cycle: 1 }] },
  ]
  return song
}

test('keys play the scale, chords and drums', (t) => {
  t.deepEqual(playForKey('bass', 'z', cMinor), {
    kind: 'notes',
    notes: [36],
    label: 'C2',
  })
  t.deepEqual(playForKey('lead', 'q', cMinor), {
    kind: 'notes',
    notes: [84],
    label: 'C6',
  })
  t.deepEqual(playForKey('drums', 'x', cMinor), {
    kind: 'pad',
    pad: 'snare',
    label: 'Snare',
  })
  t.is(playForKey('chords', 'z', cMinor)?.label, 'Cm')
  t.is(playForKey('chords', 'a', cMinor)?.label, 'Cm7')
  t.is(playForKey('bass', '1', cMinor), undefined)
  t.deepEqual(keyLabels('chords', cMinor)[0]!.slice(0, 3), ['i', 'ii°', 'III'])
})

test('songs survive a save and a load', (t) => {
  const song = recorded()
  const parsed = parseSong(serializeSong(song))
  t.is(parsed.loopTicks, BAR_TICKS)
  t.is(parsed.tracks[0]!.layers[0]!.events.length, 2)
  // Pass numbers belong to a session, so a loaded song plays everything.
  t.is(parsed.tracks[0]!.layers[0]!.events[0]!.cycle, -1)
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'song.json')
  saveSong(song, file)
  t.is(loadSong(file).tracks[1]!.layers[0]!.events[0]!.notes![0], 36)
})

test('broken song files are refused', (t) => {
  t.throws(() => parseSong('{"app":"another"}'))
  t.throws(() => parseSong('not json'))
  t.throws(() => parseSong(JSON.stringify({ app: 'other', version: 1 })))
})

test('MIDI export writes a track per part', (t) => {
  const midi = songToMidi(recorded())
  const text = Buffer.from(midi).toString('latin1')
  t.is(text.slice(0, 4), 'MThd')
  // A tempo track, then one for each part, empty or not.
  t.is(text.split('MTrk').length - 1, 5)
})

test('MIDI export leaves out muted tracks, and the rest while one is soloed', (t) => {
  const count = (song: Song) =>
    Buffer.from(songToMidi(song)).toString('latin1').split('MTrk').length - 1
  const muted = recorded()
  muted.tracks[1]!.muted = true
  t.is(count(muted), 4)
  const soloed = recorded()
  soloed.tracks[0]!.soloed = true
  t.is(count(soloed), 2)
})

test('a new jam never takes the name of a saved song', (t) => {
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = fs.mkdtempSync(
    path.join(os.tmpdir(), 'tband-')
  )
  try {
    const now = new Date(2026, 11, 12, 4, 45, 7)
    const first = jamName(now)
    t.is(first, 'Jam 2026-12-12 044507')
    saveSong(recorded(), songFile(first))
    const second = jamName(now)
    t.is(second, 'Jam 2026-12-12 044507 2')
    saveSong(recorded(), songFile(second))
    t.is(jamName(now), 'Jam 2026-12-12 044507 3')
  } finally {
    if (before === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = before
    }
  }
})

test('opening another song saves the one being played first', (t) => {
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = fs.mkdtempSync(
    path.join(os.tmpdir(), 'tband-')
  )
  try {
    saveSong({ ...recorded(), name: 'Other' }, songFile('Other'))
    const band = new Band(44_100, { ...recorded(), name: 'Jam A' })
    band.selectTrack(2)
    const open = SONG_ITEMS.find((item) => item.label === 'Open song')!
    open.action!(band)
    t.is(band.song.name, 'Other')
    t.is(band.looper.recordTrack, 0)
    t.is(loadSong(songFile('Jam A')).name, 'Jam A')
  } finally {
    if (before === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = before
    }
  }
})
