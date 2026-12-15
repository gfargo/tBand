import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import { playForKey } from '../band/layout.js'
import type { EngineEvent } from '../engine/engine.js'
import { moveToKey, rootShift, type Key } from '../music/theory.js'
import {
  allScenes,
  BAR_TICKS,
  type Layer,
  moveSongToKey,
  parseSong,
  saveSong,
  serializeSong,
} from '../song/song.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { SONG_ITEMS } from '../ui/song-items.js'
import { advance, RATE } from './helpers.js'
import { inkKey, Keys, Screen } from './terminal.js'

const cMinor: Key = { root: 0, mode: 'minor' }
const dMinor: Key = { root: 2, mode: 'minor' }
const cMajor: Key = { root: 0, mode: 'major' }
const aMinor: Key = { root: 9, mode: 'minor' }

test('the tonic moves the short way round', (t) => {
  t.is(rootShift(cMinor, dMinor), 2)
  t.is(rootShift(cMinor, { root: 11, mode: 'minor' }), -1)
  t.is(rootShift({ root: 11, mode: 'minor' }, cMinor), 1)
  t.is(rootShift(cMinor, { root: 6, mode: 'minor' }), -6)
})

test('notes move by scale degree', (t) => {
  // C minor to D minor: C Eb G Bb become D F A C.
  t.deepEqual(
    [60, 63, 67, 70].map((note) => moveToKey(note, cMinor, dMinor)),
    [62, 65, 69, 72]
  )
  // C minor to C major: the 3rd, 6th and 7th go up a half step.
  t.deepEqual(
    [60, 62, 63, 65, 67, 68, 70].map((note) => moveToKey(note, cMinor, cMajor)),
    [60, 62, 64, 65, 67, 69, 71]
  )
  // A note outside the scale keeps its distance from the tonic.
  t.is(moveToKey(61, cMinor, dMinor), 63)
  // Notes below the tonic keep their octave.
  t.is(moveToKey(58, cMinor, dMinor), 60)
})

const everyKey: Key[] = Array.from({ length: 24 }, (_, index) => ({
  root: index % 12,
  mode: index < 12 ? 'major' : 'minor',
}))

test('changing key and back gives the same notes, for every key and mode', (t) => {
  for (const from of everyKey) {
    for (const to of everyKey) {
      for (let note = 24; note <= 103; note++) {
        const there = moveToKey(note, from, to)
        t.is(
          moveToKey(there, to, from),
          note,
          `${note} from ${from.root} ${from.mode} to ${to.root} ${to.mode}`
        )
      }
    }
  }
})

test('minor to major and back keeps notes outside the scale', (t) => {
  // E, the 3rd of C major, is outside C minor.
  const twice = (note: number) =>
    moveToKey(moveToKey(note, cMinor, cMajor), cMajor, cMinor)
  t.is(twice(64), 64)
  t.is(twice(71), 71)
  // Notes outside the scale stay outside it, a half step at most away.
  for (const note of [61, 64, 66, 69, 71]) {
    const moved = moveToKey(note, cMinor, cMajor)
    t.false([0, 2, 4, 5, 7, 9, 11].includes(moved % 12), String(note))
    t.true(Math.abs(moved - note) <= 1)
  }
})

test('a tritone there and back stays in the same octave', (t) => {
  const fSharpMinor: Key = { root: 6, mode: 'minor' }
  t.is(rootShift(cMinor, fSharpMinor), -6)
  t.is(rootShift(fSharpMinor, cMinor), 6)
  t.is(moveToKey(moveToKey(60, cMinor, fSharpMinor), fSharpMinor, cMinor), 60)
})

test('in the same mode, every play key’s note moves to what that key plays in the new key', (t) => {
  for (const scale of ['pentatonic', 'diatonic', 'chromatic'] as const) {
    for (const to of [dMinor, aMinor]) {
      for (const key of 'zxcvbnmasdfghjqwertyu') {
        const before = playForKey('lead', key, {
          key: cMinor,
          scale,
          octave: 0,
        })
        const after = playForKey('lead', key, { key: to, scale, octave: 0 })
        const from = before?.kind === 'notes' ? before.notes[0]! : 0
        const moved = moveToKey(from, cMinor, to)
        // The same note name, and never far from where it was played.
        t.is(
          moved % 12,
          after?.kind === 'notes' ? after.notes[0]! % 12 : -1,
          `${scale} ${key} to ${to.root}`
        )
        t.true(Math.abs(moved - from) <= 6)
      }
    }
  }
})

test('a chord moves to the chord on the same degree', (t) => {
  for (const key of 'zxcvbnmasdfghjqwertyu') {
    const before = playForKey('chords', key, {
      key: cMinor,
      scale: 'pentatonic',
      octave: 0,
    })
    const after = playForKey('chords', key, {
      key: cMajor,
      scale: 'pentatonic',
      octave: 0,
    })
    const moved =
      before?.kind === 'notes'
        ? before.notes.map((note) => moveToKey(note, cMinor, cMajor) % 12)
        : []
    const names = (notes: number[]) =>
      [...new Set(notes)].toSorted((a, b) => a - b)
    t.deepEqual(
      names(moved),
      names(
        after?.kind === 'notes' ? after.notes.map((note) => note % 12) : []
      ),
      key
    )
  }
})

/**
A band in C minor with a bar each of drums, bass, a chord and lead.
*/
const recorded = () => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.song.loopTicks = BAR_TICKS
  band.looper.addLayer(0, [
    { tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 },
  ])
  band.looper.addLayer(1, [
    { tick: 0, length: 90, velocity: 0.8, notes: [36], cycle: -1 },
    { tick: 192, length: 90, velocity: 0.8, notes: [39], cycle: -1 },
  ])
  band.looper.addLayer(2, [
    { tick: 0, length: 300, velocity: 0.8, notes: [48, 60, 63, 67], cycle: -1 },
  ])
  band.looper.addLayer(3, [
    { tick: 96, length: 90, velocity: 0.8, notes: [72], cycle: -1 },
  ])
  return band
}

const notesOf = (band: Band, track: number) =>
  band.song.tracks[track]!.layers.flatMap((layer) =>
    layer.events.map((event) => event.notes ?? event.pad)
  )

test('changing the key moves the loop with it, and drums stay', (t) => {
  const band = recorded()
  band.setKey(dMinor)
  t.is(band.message, 'Moved the notes to D minor; Backspace takes it back')
  t.deepEqual(notesOf(band, 0), ['kick'])
  t.deepEqual(notesOf(band, 1), [[38], [41]])
  t.deepEqual(notesOf(band, 2), [[50, 62, 65, 69]])
  t.deepEqual(notesOf(band, 3), [[74]])
})

test('the loop plays the moved notes straight away', (t) => {
  const band = recorded()
  const notes: number[] = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    if (event.type === 'noteOn' && event.track === 1) {
      notes.push(event.note)
    }

    apply(event)
  }

  band.looper.play()
  advance(band, 0.2)
  band.setKey(dMinor)
  advance(band, 1.5)
  t.deepEqual(notes, [36, 41])
})

test('a key change is taken back, notes and all, one at a time', (t) => {
  const band = recorded()
  band.setKey(dMinor)
  band.setKey({ root: 2, mode: 'major' })
  t.deepEqual(notesOf(band, 1), [[38], [42]])
  band.undoKey()
  t.is(band.message, 'Back to D minor, notes and all')
  t.deepEqual(band.song.key, dMinor)
  t.deepEqual(notesOf(band, 1), [[38], [41]])
  band.undoKey()
  t.deepEqual(band.song.key, cMinor)
  t.deepEqual(notesOf(band, 1), [[36], [39]])
  t.deepEqual(notesOf(band, 2), [[48, 60, 63, 67]])
  band.undoKey()
  t.is(band.message, 'No key change to take back')
})

test('taking a key change back moves what was recorded since back too', (t) => {
  const band = recorded()
  band.setKey(dMinor)
  // An overdub in D minor: D and F, the 1st and 3rd.
  band.looper.addLayer(3, [
    { tick: 192, length: 90, velocity: 0.8, notes: [74, 77], cycle: -1 },
  ])
  band.undoKey()
  t.is(band.message, 'Back to C minor, notes and all')
  t.deepEqual(notesOf(band, 3), [[72], [72, 75]])
  t.deepEqual(notesOf(band, 1), [[36], [39]])
})

test('with notes staying as played, an overdub stays too when the key goes back', (t) => {
  const band = recorded()
  band.toggleFollowKey()
  band.setKey(dMinor)
  band.looper.addLayer(3, [
    { tick: 192, length: 90, velocity: 0.8, notes: [74], cycle: -1 },
  ])
  band.toggleFollowKey()
  band.undoKey()
  t.deepEqual(notesOf(band, 3), [[72], [74]])
})

test('the notes can stay as played instead', (t) => {
  const band = recorded()
  band.toggleFollowKey()
  t.is(band.message, 'Notes stay as played when the key changes')
  band.setKey(dMinor)
  t.deepEqual(notesOf(band, 1), [[36], [39]])
  // Still undoable: the key goes back.
  band.undoKey()
  t.deepEqual(band.song.key, cMinor)
})

test('whether notes follow the key saves with the song', (t) => {
  const band = recorded()
  t.true(parseSong(serializeSong(band.song)).followKey)
  band.toggleFollowKey()
  t.false(parseSong(serializeSong(band.song)).followKey)
  // Older songs follow the key.
  t.true(parseSong(JSON.stringify({ app: 'tband', version: 1 })).followKey)
})

test('on the Song screen ← → move the key and Backspace takes it back', (t) => {
  const band = recorded()
  const controls = new Controls({ band, initialView: 'song' })
  const press = (input: string, flags: Parameters<typeof inkKey>[0] = {}) => {
    controls.handleInput(input, inkKey(flags))
  }

  t.is(SONG_ITEMS[controls.getState().songItem]!.label, 'Key')
  press('', { rightArrow: true })
  press('', { rightArrow: true })
  t.deepEqual(band.song.key, dMinor)
  t.deepEqual(notesOf(band, 3), [[74]])
  press('\u{7F}', { backspace: true })
  press('\u{7F}', { backspace: true })
  t.deepEqual(band.song.key, cMinor)
  t.deepEqual(notesOf(band, 3), [[72]])

  // The Notes item sits under Mode.
  press('', { downArrow: true })
  press('', { downArrow: true })
  t.is(SONG_ITEMS[controls.getState().songItem]!.label, 'Notes')
  press('', { rightArrow: true })
  t.false(band.song.followKey)

  // Off the Song screen, Backspace still takes back notes.
  press('', { escape: true })
  press('\u{7F}', { backspace: true })
  t.is(band.message, 'Took back the last layer')
  controls.dispose()
})

test('opening another song forgets the key changes', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'other.json')
  saveSong(recorded().song, file)
  const band = recorded()
  band.setKey(dMinor)
  band.load(file)
  band.undoKey()
  t.is(band.message, 'No key change to take back')
  t.deepEqual(band.song.key, cMinor)
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [56, 18],
] as const) {
  test.serial(`the Song screen fits ${columns} by ${rows}`, async (t) => {
    const screen = new Screen(columns, rows)
    const input = new Keys()
    const band = recorded()
    const app = render(<App band={band} initialView="song" />, {
      stdout: screen as unknown as NodeJS.WriteStream,
      stdin: input as unknown as NodeJS.ReadStream,
      stderr: screen as unknown as NodeJS.WriteStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    })
    await wait(50)
    input.press('\u{1B}[C')
    await wait(50)
    const text = screen.last
    app.unmount()
    const lines = text.split('\n')
    t.true(lines.length <= rows)
    t.true(lines.every((line) => [...line].length <= columns))
    t.regex(text, /Key {10}C#/v)
    t.regex(text, /Notes {8}move with the key/v)
    t.regex(text, /Moved the notes to C# minor/v)
    t.regex(text, columns > 56 ? /⌫ take back key/v : /⌫ take back/v)
  })
}

test('a song changes key as the app does, in every scene', (t) => {
  const song = parseSong(serializeSong(recorded().song))
  song.scenes.push({
    loopTicks: BAR_TICKS,
    layers: [
      [],
      [
        {
          events: [
            { tick: 0, length: 90, velocity: 0.8, notes: [43], cycle: -1 },
          ],
        },
      ],
    ],
  })
  moveSongToKey(song, dMinor)
  t.deepEqual(song.key, dMinor)
  const played = (layers: Layer[]) =>
    layers.flatMap((layer) =>
      layer.events.map((event) => event.notes ?? event.pad)
    )
  const scenes = allScenes(song).map((scene) =>
    scene.layers.map((layers) => played(layers))
  )
  t.deepEqual(scenes[0]?.[0], ['kick'])
  t.deepEqual(scenes[0]?.[1], [[38], [41]])
  t.deepEqual(scenes[0]?.[2], [[50, 62, 65, 69]])
  t.deepEqual(scenes[1]?.[1], [[45]])
  // With notes staying as played, only the key changes.
  song.followKey = false
  moveSongToKey(song, cMinor)
  t.deepEqual(song.key, cMinor)
  t.deepEqual(song.scenes[1]?.layers[1]?.[0]?.events[0]?.notes, [45])
})
