import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { DRUM_CHANNEL, encodeMidi } from '@gfargo/tsoundkit/midi'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { temporaryFolder } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { Converter } from '../convert/converter.js'
import {
  defaultPart,
  fileLoopTicks,
  midiParts,
  midiToEvents,
  partsFor,
  type MidiMusical,
} from '../convert/from-midi.js'
import { readMidi, type MidiFile } from '../convert/midi-file.js'
import { songToMidi } from '../song/export.js'
import { BAR_TICKS, newSong, type RecordedEvent } from '../song/song.js'
import ConvertPanel from '../ui/convert-panel.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { advance, hum, RATE, tap } from './helpers.js'

/**
A loop saved by tPiano 0.x (key 9): seven notes, C D E F G A B, at 120 BPM,
two bars, one track on channel 1, as tSoundKit writes it.
*/
const TPIANO_LOOP =
  'TVRoZAAAAAYAAAABAGBNVHJrAAAAWQD/AwZ0UGlhbm8A/1EDB6EgAP9YBAQCGAgAwAAAkDxQYJA+UDCQQFAwkEFQMJBDUGCQRVAwkEdQgV+AQwABgDwAC4BBAAqAQAAEgEcACIA+AAOARQB8/y8A'

/**
A pattern saved by `tdrums export beat.mid`: the default first pattern at
100 BPM, one bar of General MIDI drums on channel 10.
*/
const TDRUMS_BEAT =
  'TVRoZAAAAAYAAAABAGBNVHJrAAAAtwD/AxB0RHJ1bXMgcGF0dGVybiAxAP9RAwknwAD/WAQEAhgIAJkkfACZKlwMiSQAAIkqACSZKlwAmS5cDIkqAACJLgAkmSRcAJknXACZKlwMiSQAAIknAACJKgAkmSpcAJkuXAyJKgAAiS4AJJkkfACZKlwMiSQAAIkqACSZKlwAmS5cDIkqAACJLgAkmSRcAJknXACZKlwMiSQAAIknAACJKgAkmSpcAJkuXAyJKgAAiS4AJP8vAA=='

/**
A pattern saved by `tbass export line.mid`: the default first pattern at
120 BPM, one bar of General MIDI synth bass on channel 1, with accents as
louder notes and slides as notes that run into the next.
*/
const TBASS_LINE =
  'TVRoZAAAAAYAAAABAGBNVHJrAAAAmQD/Aw90QmFzcyBwYXR0ZXJuIDEA/1EDB6EgAP9YBAQCGAgAwCYAkCR4DIAkAAyQJFQMgCQADJAwVBiQJFQCgDAACoAkACSQJ3gMgCcADJAkVAyAJAAMkCtUGJAfVAKAKwAKgB8ADJAkeAyAJAAkkCJUGJAkVAKAIgAKgCQADJAneBiQKVQCgCcACoApAAyQMHgMgDAADP8vAA=='

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))

const inScale: MidiMusical = {
  key: { root: 0, mode: 'minor' },
  scale: 'pentatonic',
  snap: 'scale',
}
const asPlayed: MidiMusical = { ...inScale, snap: 'chromatic' }
const fresh = { loopTicks: 0, grid: 0 }

const pitches = (events: readonly RecordedEvent[]) =>
  events.map((event) => event.notes)

test("tPiano's saved loop reads note for note", (t) => {
  const file = readMidi(bytes(TPIANO_LOOP))
  t.is(file.format, 0)
  t.is(file.ticksPerBeat, 96)
  t.is(file.tempo, 120)
  t.deepEqual(file.timeSignature, [4, 4])
  t.is(file.end, 2 * BAR_TICKS)
  t.deepEqual(file.trackNames, ['tPiano'])
  t.deepEqual(
    file.notes.map((note) => [note.tick, note.note, note.velocity]),
    [
      [0, 60, 80],
      [96, 62, 80],
      [144, 64, 80],
      [192, 65, 80],
      [240, 67, 80],
      [336, 69, 80],
      [384, 71, 80],
    ]
  )
  t.true(file.notes.every((note) => note.channel === 0 && note.duration > 0))
})

test("tDrums' saved pattern reads as drums on channel 10", (t) => {
  const file = readMidi(bytes(TDRUMS_BEAT))
  t.is(file.tempo, 100)
  t.is(file.end, BAR_TICKS)
  t.is(file.notes.length, 18)
  t.true(file.notes.every((note) => note.channel === DRUM_CHANNEL))
  const [part] = midiParts(file)
  t.true(part!.drums)
  t.is(part!.name, 'tDrums pattern 1')
})

test('a tPiano loop comes onto the lead in the key, its length the loop', (t) => {
  const file = readMidi(bytes(TPIANO_LOOP))
  const lead = midiToEvents(file, file.notes, 'lead', { ...inScale, ...fresh })
  t.is(lead.loopTicks, 2 * BAR_TICKS)
  t.is(lead.dropped, 0)
  // C D E F G A B into C minor pentatonic: C Eb Eb F G Bb Bb.
  t.deepEqual(pitches(lead.events), [[60], [63], [63], [65], [67], [70], [70]])
  t.deepEqual(
    pitches(
      midiToEvents(file, file.notes, 'lead', { ...asPlayed, ...fresh }).events
    ),
    [[60], [62], [64], [65], [67], [69], [71]]
  )
  t.is(lead.events[0]!.velocity, 80 / 127)
})

test('a tDrums pattern plays the same pads', (t) => {
  const file = readMidi(bytes(TDRUMS_BEAT))
  const drums = midiToEvents(file, file.notes, 'drums', {
    ...inScale,
    ...fresh,
  })
  t.is(drums.loopTicks, BAR_TICKS)
  t.is(drums.unknown, 0)
  t.is(drums.events.length, 18)
  t.deepEqual(
    drums.events
      .slice(0, 4)
      .map((event) => [event.tick, event.pad, event.length]),
    [
      [0, 'kick', 0],
      [0, 'closedHat', 0],
      [48, 'closedHat', 0],
      [48, 'openHat', 0],
    ]
  )
})

test('a tBass line comes onto the bass note for note', (t) => {
  const file = readMidi(bytes(TBASS_LINE))
  t.is(file.tempo, 120)
  t.is(file.end, BAR_TICKS)
  const parts = midiParts(file)
  t.deepEqual(
    parts.map((part) => [part.name, part.drums]),
    [['tBass pattern 1', false]]
  )
  const melodic = partsFor(parts, 'bass')
  t.is(defaultPart(melodic, 'bass'), 0)
  const bass = midiToEvents(file, melodic[0]!.notes, 'bass', {
    ...asPlayed,
    ...fresh,
  })
  t.is(bass.loopTicks, BAR_TICKS)
  t.is(bass.dropped, 0)
  t.deepEqual(
    pitches(bass.events).flat(),
    [36, 36, 48, 36, 39, 36, 43, 31, 36, 34, 36, 39, 41, 48]
  )
  // Accents are the louder notes.
  t.deepEqual(
    bass.events.map((event) => event.velocity > 0.9),
    [
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
    ]
  )
})

/**
A band with a bass line, a chord and a drum hit on a one-bar loop.
*/
const playedSong = () => {
  const song = { ...newSong(), loopTicks: BAR_TICKS, tempo: 110 }
  song.tracks[0]!.layers = [
    { events: [{ tick: 0, length: 0, velocity: 1, pad: 'snare', cycle: -1 }] },
  ]
  song.tracks[1]!.layers = [
    {
      events: [
        { tick: 0, length: 96, velocity: 0.8, notes: [36], cycle: -1 },
        { tick: 192, length: 96, velocity: 0.8, notes: [43], cycle: -1 },
      ],
    },
  ]
  song.tracks[2]!.layers = [
    {
      events: [
        {
          tick: 96,
          length: 192,
          velocity: 0.6,
          notes: [60, 63, 67],
          cycle: -1,
        },
      ],
    },
  ]
  return song
}

test("tBand's own export comes back part by part", (t) => {
  const file = readMidi(songToMidi(playedSong()))
  t.is(file.format, 1)
  t.is(file.tempo, 110)
  const parts = midiParts(file)
  t.deepEqual(
    parts.map((part) => [part.name, part.drums]),
    [
      ['Drums (Circuit)', true],
      ['Bass (Round Sub)', false],
      ['Chords (Glass Keys)', false],
    ]
  )
  const melodic = partsFor(parts, 'bass')
  t.is(melodic.length, 2)
  // Each track starts on its own part.
  t.is(melodic[defaultPart(melodic, 'bass')]!.name, 'Bass (Round Sub)')
  t.is(melodic[defaultPart(melodic, 'chords')]!.name, 'Chords (Glass Keys)')
  t.is(defaultPart(melodic, 'lead'), 0)

  const chords = melodic[1]!
  const events = midiToEvents(file, chords.notes, 'chords', {
    ...asPlayed,
    ...fresh,
  })
  // Notes that start and end together come back as one chord.
  t.deepEqual(
    events.events.map((event) => [event.tick, event.length, event.notes]),
    [[96, 192, [60, 63, 67]]]
  )
  const bass = midiToEvents(file, melodic[0]!.notes, 'bass', {
    ...asPlayed,
    ...fresh,
  })
  t.deepEqual(pitches(bass.events), [[36], [43]])
  t.is(bass.loopTicks, BAR_TICKS)
})

test('every part of a track on three channels says its channel', (t) => {
  const note = (channel: number) => ({
    track: 1,
    channel,
    note: 60,
    tick: 0,
    duration: 96,
    velocity: 100,
  })
  const file: MidiFile = {
    format: 1,
    ticksPerBeat: 96,
    tempo: undefined,
    timeSignature: undefined,
    trackNames: [undefined, 'Piano'],
    notes: [note(0), note(1), note(2)],
    end: 384,
  }
  t.deepEqual(
    midiParts(file).map((part) => part.name),
    ['Piano (channel 1)', 'Piano (channel 2)', 'Piano (channel 3)']
  )
})

test('times scale from the file’s beat length, and snap to the grid', (t) => {
  const midi = encodeMidi(
    [
      {
        channel: 0,
        notes: [
          { tick: 0, note: 60, velocity: 100, duration: 480 },
          // A sixteenth late of the second beat, a little early.
          { tick: 590, note: 62, velocity: 100, duration: 240 },
        ],
      },
    ],
    { tempo: 90, ticksPerBeat: 480, end: 1920 }
  )
  const file = readMidi(midi)
  t.is(file.ticksPerBeat, 480)
  const free = midiToEvents(file, file.notes, 'lead', { ...asPlayed, ...fresh })
  t.deepEqual(
    free.events.map((event) => [event.tick, event.length]),
    [
      [0, 96],
      [118, 48],
    ]
  )
  const snapped = midiToEvents(file, file.notes, 'lead', {
    ...asPlayed,
    loopTicks: 0,
    grid: 24,
  })
  t.is(snapped.events[1]!.tick, 120)
})

test('a song with a loop keeps it and leaves out what falls past it', (t) => {
  const file = readMidi(bytes(TPIANO_LOOP))
  const lead = midiToEvents(file, file.notes, 'lead', {
    ...asPlayed,
    loopTicks: BAR_TICKS,
    grid: 0,
  })
  t.is(lead.loopTicks, BAR_TICKS)
  t.is(lead.events.length, 6)
  t.is(lead.dropped, 1)
  t.true(lead.events.every((event) => event.length <= BAR_TICKS))
})

test('the loop a file sets is whole bars, from 1 to 32', (t) => {
  const file = (end: number, ticksPerBeat = 96): MidiFile => ({
    format: 0,
    ticksPerBeat,
    tempo: undefined,
    timeSignature: undefined,
    trackNames: [],
    notes: [],
    end,
  })
  t.is(fileLoopTicks(file(0)), BAR_TICKS)
  t.is(fileLoopTicks(file(200)), BAR_TICKS)
  t.is(fileLoopTicks(file(384)), BAR_TICKS)
  // A note end a hair past the bar line doesn't add a bar.
  t.is(fileLoopTicks(file(386)), BAR_TICKS)
  t.is(fileLoopTicks(file(500)), 2 * BAR_TICKS)
  t.is(fileLoopTicks(file(3 * 1920, 480)), 3 * BAR_TICKS)
  t.is(fileLoopTicks(file(100 * BAR_TICKS)), 32 * BAR_TICKS)
})

test('drum notes with no pad are counted and left out', (t) => {
  const file = readMidi(
    encodeMidi(
      [
        {
          channel: DRUM_CHANNEL,
          notes: [
            { tick: 0, note: 35, velocity: 100, duration: 10 },
            { tick: 96, note: 40, velocity: 100, duration: 10 },
            { tick: 192, note: 81, velocity: 100, duration: 10 },
          ],
        },
      ],
      { tempo: 120, end: 384 }
    )
  )
  const drums = midiToEvents(file, file.notes, 'drums', {
    ...inScale,
    ...fresh,
  })
  t.deepEqual(
    drums.events.map((event) => event.pad),
    ['kick', 'snare']
  )
  t.is(drums.unknown, 1)
})

/**
Standard MIDI File bytes from a header and track chunks written by hand.
*/
const smf = (division: number, ...tracks: number[][]) => {
  const chunk = (type: string, data: number[]) => [
    ...[...type].map((char) => char.codePointAt(0)!),
    (data.length >>> 24) & 0xff,
    (data.length >>> 16) & 0xff,
    (data.length >>> 8) & 0xff,
    data.length & 0xff,
    ...data,
  ]
  return new Uint8Array([
    ...chunk('MThd', [0, 1, 0, tracks.length, division >> 8, division & 0xff]),
    ...tracks.flatMap((track) => chunk('MTrk', track)),
  ])
}

test('running status, note-on at velocity 0 and stray chunks read right', (t) => {
  const file = readMidi(
    new Uint8Array([
      ...smf(
        96,
        [
          // A sysex message, a program change, then notes in running status.
          0x00, 0xf0, 0x03, 0x7e, 0x7f, 0xf7, 0x00, 0xc0, 0x05, 0x00, 0x90,
          0x3c, 0x40, 0x60, 0x3c, 0x00, 0x00, 0x40, 0x50, 0x30, 0x80, 0x40,
          0x00,
          // A note never let go, which ends with the track.
          0x00, 0x90, 0x43, 0x40, 0x81, 0x00, 0xff, 0x2f, 0x00,
        ]
      ),
      // A chunk tBand doesn't know comes after.
      0x58,
      0x46,
      0x49,
      0x48,
      0,
      0,
      0,
      2,
      1,
      2,
    ])
  )
  t.deepEqual(
    file.notes.map((note) => [note.tick, note.note, note.duration]),
    [
      [0, 60, 96],
      [96, 64, 48],
      [144, 67, 128],
    ]
  )
  t.is(file.end, 272)
})

test('a file that can’t be read says why', (t) => {
  t.throws(() => readMidi(new TextEncoder().encode('RIFF....WAVEfmt ')), {
    message: "This isn't a MIDI file",
  })
  t.throws(() => readMidi(smf(0xe2_50, [0x00, 0xff, 0x2f, 0x00])), {
    message: 'The file counts time in SMPTE frames, not beats',
  })
  t.throws(() => readMidi(smf(96, [0x00, 0x90, 0x3c])), {
    message: 'The file ends in the middle of a track',
  })
  t.throws(() => readMidi(smf(96, [0x00, 0x3c, 0x40])), {
    message: /^The file's events don't make sense/v,
  })
})

test('a file that is too big, or has too many notes, is refused', (t) => {
  const big = new Uint8Array(17 * 1024 * 1024)
  big.set(smf(96, [0x00, 0xff, 0x2f, 0x00]))
  t.throws(() => readMidi(big), { message: /too big to read as MIDI/v })
  // Over a million note-ons, each a tick apart, in running status.
  const notes = Array.from({ length: 1_000_001 }, (_, index) => [
    0x01,
    ...(index === 0 ? [0x90] : []),
    index % 128,
    0x40,
  ]).flat()
  t.throws(() => readMidi(smf(96, notes)), {
    message: /more than 1,000,000 notes/v,
  })
})

const folder = () => temporaryFolder('tband-midi-')

const converterWith = (band: Band, files: Record<string, Uint8Array>) => {
  const directory = folder()
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(directory, name), data)
  }

  return new Converter(band, { directory })
}

const value = (converter: Converter, id: string) =>
  converter.getState().items.find((item) => item.id === id)?.value

test('the Convert screen brings a tPiano loop onto the lead', async (t) => {
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = converterWith(band, {
    'tpiano-loop.mid': bytes(TPIANO_LOOP),
  })
  t.deepEqual(
    converter.getState().items.map((item) => item.label),
    ['From', 'Part', 'Snap notes', 'Go']
  )
  t.is(value(converter, 'source'), 'tpiano-loop.mid')
  t.is(value(converter, 'part'), 'tPiano, 7 notes')
  t.is(value(converter, 'go'), 'press Enter to bring it in (onto Lead)')
  converter.run()
  const lead = band.song.tracks[3]!
  t.is(lead.layers.length, 1)
  t.is(lead.layers[0]!.events.length, 7)
  t.is(band.song.loopTicks, 2 * BAR_TICKS)
  t.is(
    converter.getState().status,
    'Added 7 notes (C4 to Bb4) to Lead as a new layer; Backspace undoes it. The loop is 2 bars, as in the file. The file is at 120 BPM; the song stays at 96.'
  )
  // Backspace takes the whole layer back.
  band.undo()
  t.is(lead.layers.length, 0)
  await converter.dispose()
})

test('the Convert screen brings a tDrums beat onto the drums', async (t) => {
  const band = new Band(RATE)
  band.song.loopTicks = 2 * BAR_TICKS
  const converter = converterWith(band, {
    'beat.mid': bytes(TDRUMS_BEAT),
  })
  t.deepEqual(
    converter.getState().items.map((item) => item.label),
    ['From', 'Part', 'Go']
  )
  t.is(value(converter, 'part'), 'tDrums pattern 1, 18 hits')
  converter.run()
  t.is(band.song.tracks[0]!.layers[0]!.events.length, 18)
  // The song's loop stays as it was.
  t.is(band.song.loopTicks, 2 * BAR_TICKS)
  t.regex(
    converter.getState().status!,
    /^Added 18 hits to Drums as a new layer/v
  )
  await converter.dispose()
})

test('drums only go on the drums track, and notes only on the others', async (t) => {
  const band = new Band(RATE)
  band.selectTrack(1)
  const converter = converterWith(band, {
    'beat.mid': bytes(TDRUMS_BEAT),
    'loop.mid': bytes(TPIANO_LOOP),
  })
  t.is(value(converter, 'part'), 'only drums in this file')
  converter.run()
  t.is(
    converter.getState().status,
    'beat.mid only has drums (channel 10). Pick the drums track (1) to bring them in.'
  )
  t.is(band.song.tracks[1]!.layers.length, 0)

  band.selectTrack(0)
  converter.change(0, 1)
  t.is(value(converter, 'part'), 'no drums in this file')
  converter.run()
  t.regex(converter.getState().status!, /^loop\.mid has no drums/v)
  t.is(band.song.tracks[0]!.layers.length, 0)
  await converter.dispose()
})

test('a file waits for the first take to close, so the loop keeps its length', async (t) => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  const converter = converterWith(band, {
    'loop.mid': bytes(TPIANO_LOOP),
    'line.wav': encodeWav(hum([60, 64], 0.25), RATE, 1),
  })
  band.record()
  advance(band, 0.2)
  tap(band, 'x')
  advance(band, 0.5)
  t.is(band.looper.state, 'first')
  band.selectTrack(3)
  for (const source of ['line.wav', 'loop.mid']) {
    t.true(value(converter, 'source')!.startsWith(source))
    converter.run()
    t.is(
      converter.getState().status,
      'Close the loop first, then bring the file in'
    )
    converter.change(0, 1)
  }

  t.is(band.song.loopTicks, 0)
  t.is(band.song.tracks[3]!.layers.length, 0)
  // Closed after a bar, the take sets the loop and the file fits in it.
  advance(band, 1.3)
  band.record()
  t.is(band.song.loopTicks, BAR_TICKS)
  converter.change(0, 1)
  t.true(value(converter, 'source')!.startsWith('loop.mid'))
  converter.run()
  t.regex(
    converter.getState().status!,
    /^Added 6 notes .* Left out 1 note past the loop's 1 bar\.$/v
  )
  t.is(band.song.loopTicks, BAR_TICKS)
  t.is(band.song.tracks[3]!.layers.length, 1)
  t.is(band.song.tracks[0]!.layers[0]!.events[0]!.tick, 0)
  band.looper.stop()
  await converter.dispose()
})

test('Part picks one part of a file, or every part', async (t) => {
  const band = new Band(RATE)
  band.selectTrack(2)
  const converter = converterWith(band, {
    'song.mid': songToMidi(playedSong()),
  })
  // Chords start on the chords part.
  t.is(
    value(converter, 'part'),
    'Chords (Glass Keys), 3 notes  (2/3, ← → for more)'
  )
  converter.change(1, 1)
  t.is(value(converter, 'part'), 'every part (2 parts)  (3/3, ← → for more)')
  converter.change(1, 1)
  t.is(
    value(converter, 'part'),
    'Bass (Round Sub), 2 notes  (1/3, ← → for more)'
  )
  // Snap off keeps the notes as in the file.
  converter.change(2, 1)
  t.is(value(converter, 'snap'), 'off: as in the file')
  converter.run()
  t.deepEqual(pitches(band.song.tracks[2]!.layers[0]!.events), [[36], [43]])

  // Another track starts on its own part again.
  band.selectTrack(1)
  t.is(
    value(converter, 'part'),
    'Bass (Round Sub), 2 notes  (1/3, ← → for more)'
  )
  await converter.dispose()
})

test('a file that isn’t MIDI says so on the Convert screen', async (t) => {
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = converterWith(band, {
    'notes.mid': new TextEncoder().encode('hello'),
  })
  t.is(value(converter, 'part'), "can't read it: This isn't a MIDI file")
  converter.run()
  t.is(
    converter.getState().status,
    "Couldn't read notes.mid: This isn't a MIDI file"
  )
  await converter.dispose()
})

test('the Convert screen draws a MIDI file’s lines', async (t) => {
  const band = new Band(RATE)
  band.selectTrack(3)
  const converter = converterWith(band, { 'loop.mid': bytes(TPIANO_LOOP) })
  const state = converter.getState()
  const { lastFrame, unmount } = render(
    <ConvertPanel
      items={state.items}
      selected={0}
      status={state.status}
      busy={false}
    />
  )
  const frame = lastFrame()!
  unmount()
  t.is(
    frame,
    [
      'Convert audio or MIDI into notes for this track',
      ' From         loop.mid',
      ' Part         tPiano, 7 notes',
      ' Snap notes   to C minor pentatonic',
      ' Go           press Enter to bring it in (onto Lead)',
      '',
      'Pick a WAV or MIDI file, or the microphone, then press Enter.',
    ].join('\n')
  )
  await converter.dispose()
})

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin.js')

const convert = (...flags: string[]) =>
  spawnSync(process.execPath, [bin, 'convert', ...flags], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
  })

test('tband convert reads a MIDI file and writes it back out', (t) => {
  const directory = folder()
  const input = path.join(directory, 'loop.mid')
  const out = path.join(directory, 'out.mid')
  fs.writeFileSync(input, bytes(TPIANO_LOOP))
  const result = convert(input, '--track', 'lead', '--out', out)
  t.is(result.status, 0)
  t.regex(result.stdout, /^The file is at 120 BPM; tBand plays it at 96/v)
  t.regex(result.stdout, /^1\.1\.1 {4}C4 +velocity 0\.63$/mv)
  t.regex(result.stdout, /^7 notes in 2 bars at 96 BPM$/mv)
  const written = readMidi(fs.readFileSync(out))
  t.deepEqual(
    written.notes.map((note) => note.note),
    [60, 63, 63, 65, 67, 70, 70]
  )

  const drums = convert(input, '--track', 'drums')
  t.is(drums.status, 1)
  t.regex(drums.stderr, /has no drums \(channel 10\) for --track drums/v)
})

test('the help names MIDI on the Convert screen', (t) => {
  const screens = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Screens')![1]
  )
  t.is(screens.get('I'), 'Convert: audio, MIDI')
})
