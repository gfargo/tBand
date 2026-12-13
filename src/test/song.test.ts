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
  writeFileAtomic,
  type Song,
} from '../song/song.js'
import { SONG_ITEMS } from '../ui/song-items.js'
import { parseMidi } from './midi-file.js'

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

test('MIDI export writes a tempo track, then a track per part', (t) => {
  const song = recorded()
  song.name = 'Night drive'
  const midi = parseMidi(songToMidi(song))
  t.is(midi.format, 1)
  t.is(midi.ticksPerBeat, 96)
  // A tempo track, then one for each part, empty or not.
  t.is(midi.tracks.length, 5)
  const [tempo, drums, bass, chords, lead] = midi.tracks
  t.is(tempo!.name, 'Night drive')
  t.is(tempo!.tempo, Math.round(60_000_000 / song.tempo))
  t.deepEqual(tempo!.timeSignature, [4, 4])
  t.deepEqual(
    midi.tracks.slice(1).map((track) => track.name),
    [
      `Drums (${song.tracks[0]!.sound.name})`,
      `Bass (${song.tracks[1]!.sound.name})`,
      `Chords (${song.tracks[2]!.sound.name})`,
      `Lead (${song.tracks[3]!.sound.name})`,
    ]
  )
  // Drums on channel 10 with General MIDI notes and no program.
  t.is(drums!.program, undefined)
  t.deepEqual(drums!.notes, [
    { tick: 0, note: 36, velocity: 127, duration: 12, channel: 9 },
    { tick: 192, note: 38, velocity: 102, duration: 12, channel: 9 },
  ])
  // The others on their own channels, with a program each.
  t.is(bass!.program, 38)
  t.deepEqual(bass!.notes, [
    { tick: 0, note: 36, velocity: 114, duration: 96, channel: 0 },
  ])
  t.is(chords!.program, 4)
  t.is(lead!.program, 80)
  t.deepEqual(lead!.notes, [])
  // Every track lasts the whole loop, quiet end included.
  t.true(midi.tracks.every((track) => track.end === BAR_TICKS))
})

test('MIDI export repeats the loop for each pass', (t) => {
  const midi = parseMidi(songToMidi(recorded(), 2))
  t.deepEqual(
    midi.tracks[1]!.notes.map((note) => [note.tick, note.note]),
    [
      [0, 36],
      [192, 38],
      [BAR_TICKS, 36],
      [BAR_TICKS + 192, 38],
    ]
  )
  t.true(midi.tracks.every((track) => track.end === BAR_TICKS * 2))
})

test('MIDI export cuts a note that runs past the loop at its end', (t) => {
  const song = recorded()
  song.tracks[2]!.layers = [
    {
      events: [
        { tick: 288, length: 300, velocity: 0.5, notes: [60, 64], cycle: 1 },
      ],
    },
  ]
  const { notes } = parseMidi(songToMidi(song)).tracks[3]!
  t.deepEqual(
    notes.map((note) => [note.note, note.tick, note.duration, note.channel]),
    [
      [60, 288, BAR_TICKS - 288, 1],
      [64, 288, BAR_TICKS - 288, 1],
    ]
  )
})

test('MIDI export leaves out muted tracks, and the rest while one is soloed', (t) => {
  const names = (song: Song) =>
    parseMidi(songToMidi(song))
      .tracks.slice(1)
      .map((track) => track.name!.split(' ', 1)[0])
  const muted = recorded()
  muted.tracks[1]!.muted = true
  t.deepEqual(names(muted), ['Drums', 'Chords', 'Lead'])
  const soloed = recorded()
  soloed.tracks[0]!.soloed = true
  // Still a tempo track and a track of its own, as with more parts.
  t.deepEqual(names(soloed), ['Drums'])
  t.is(parseMidi(songToMidi(soloed)).format, 1)
})

test('a MIDI export from the Song screen never writes over another file', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const band = new Band(44_100, recorded())
  const file = path.join(directory, 'take.mid')
  t.is(band.exportMidi(file), file)
  t.is(band.exportMidi(file), path.join(directory, 'take-2.mid'))
  t.is(band.message, 'Wrote take-2.mid')
  t.deepEqual(fs.readdirSync(directory).toSorted(), ['take-2.mid', 'take.mid'])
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

test('songs named in another script get files of their own', (t) => {
  const tokyo = songFile('東京')
  const kyoto = songFile('京都')
  t.not(tokyo, kyoto)
  t.not(path.basename(tokyo), 'untitled.json')
  t.is(songFile('東京'), tokyo)
  t.is(path.basename(songFile('Morning Jam!')), 'morning-jam.json')
  t.is(path.basename(songFile('  ')), 'untitled.json')
})

test('a save that fails leaves the old song whole', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'song.json')
  saveSong(recorded(), file)
  const before = fs.readFileSync(file, 'utf8')
  // A directory where the temporary file goes makes the write fail.
  fs.mkdirSync(`${file}.${process.pid}.tmp`)
  t.throws(() => {
    writeFileAtomic(file, 'half a song')
  })
  t.is(fs.readFileSync(file, 'utf8'), before)
  t.deepEqual(fs.readdirSync(directory).toSorted(), [
    'song.json',
    `song.json.${process.pid}.tmp`,
  ])
})
