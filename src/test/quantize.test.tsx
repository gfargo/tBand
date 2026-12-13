import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { Band } from '../band/band.js'
import { readSettings } from '../settings.js'
import {
  loadSong,
  newSong,
  parseSong,
  quantizeTicks,
  saveSong,
  serializeSong,
} from '../song/song.js'
import { SONG_ITEMS } from '../ui/song-items.js'
import Help from '../ui/help.js'
import { advance, RATE, tap } from './helpers.js'

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))

const recordTwoHits = (band: Band) => {
  band.setTempo(120)
  band.song.metronome = false
  band.record()
  advance(band, 0.3)
  tap(band, 'z')
  // 0.45 s after the first hit: 86.4 ticks at 120 BPM.
  advance(band, 0.4)
  tap(band, 'x')
  advance(band, 0.2)
  band.record()
  return band.song.tracks[0]!.layers.flatMap((layer) => layer.events)
}

test('the grid goes down to 1/32, in ticks', (t) => {
  t.is(quantizeTicks('off'), 0)
  t.is(quantizeTicks('1/4'), 96)
  t.is(quantizeTicks('1/16'), 24)
  t.is(quantizeTicks('1/32'), 12)
})

for (const [quantize, tick] of [
  ['1/32', 84],
  ['1/16', 96],
  ['off', 86],
] as const) {
  test(`recording on ${quantize} snaps a late hit to tick ${tick}`, (t) => {
    const band = new Band(RATE)
    band.song.quantize = quantize
    const events = recordTwoHits(band)
    t.deepEqual(
      events.map((event) => [event.pad, event.tick]),
      [
        ['kick', 0],
        ['snare', tick],
      ]
    )
  })
}

test('8 steps through every grid and keeps the choice', (t) => {
  const band = new Band(RATE)
  const kept: string[] = []
  band.onQuantize = (quantize) => {
    kept.push(quantize)
  }

  for (let step = 0; step < 5; step++) {
    band.cycleQuantize()
  }

  t.deepEqual(kept, ['1/32', 'off', '1/4', '1/8', '1/16'])
  t.is(band.song.quantize, '1/16')
  t.is(band.message, 'Quantize 1/16')
  band.cycleQuantize(-1)
  t.is(band.song.quantize, '1/8')
  t.is(band.defaultQuantize, '1/8')
})

test('the Song screen changes the grid both ways and keeps it', (t) => {
  const band = new Band(RATE)
  const kept: string[] = []
  band.onQuantize = (quantize) => {
    kept.push(quantize)
  }

  const item = SONG_ITEMS.find((each) => each.label === 'Quantize')!
  item.change!(band, -1, false)
  t.is(item.value(band), '1/8')
  item.change!(band, 1, false)
  item.change!(band, 1, false)
  t.is(item.value(band), '1/32')
  t.deepEqual(kept, ['1/8', '1/16', '1/32'])
})

test('a saved song keeps its own grid; one that names none takes the default', (t) => {
  const own = serializeSong({ ...newSong(), quantize: '1/32' })
  t.is(parseSong(own).quantize, '1/32')
  t.is(parseSong(own, { quantize: '1/4' }).quantize, '1/32')

  const data = JSON.parse(own) as Record<string, unknown>
  delete data['quantize']
  const none = JSON.stringify(data)
  t.is(parseSong(none).quantize, '1/16')
  t.is(parseSong(none, { quantize: '1/8' }).quantize, '1/8')

  data['quantize'] = '1/3'
  t.is(parseSong(JSON.stringify(data), { quantize: 'off' }).quantize, 'off')
})

test('a song opened in the app without a grid takes the kept one', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'old.json')
  saveSong(newSong(), file)
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
    string,
    unknown
  >
  delete data['quantize']
  fs.writeFileSync(file, JSON.stringify(data))

  const band = new Band(RATE)
  band.defaultQuantize = '1/32'
  band.load(file)
  t.is(band.song.quantize, '1/32')
  t.is(loadSong(file).quantize, '1/16')
  fs.rmSync(directory, { recursive: true })
})

test('the settings file keeps a grid, and one tBand cannot use is skipped', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ quantize: '1/32', tempo: 100 }))
  t.deepEqual(readSettings(file).values, { quantize: '1/32', tempo: 100 })

  fs.writeFileSync(file, JSON.stringify({ quantize: '1/3' }))
  const read = readSettings(file)
  t.deepEqual(read.values, {})
  t.deepEqual(read.problems, [
    `"quantize" in ${file} must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped`,
  ])
})

test('help shows the grid', (t) => {
  const { lastFrame } = render(
    <Help width={100} modeText="real" quantize="1/32" />
  )
  t.regex(lastFrame() ?? '', /5 {2}8 {2}9 +click, grid 1\/32, scale/v)
  const off = render(<Help width={80} modeText="real" quantize="off" />)
  t.regex(off.lastFrame() ?? '', /click, grid off, scale/v)
})

test('at 80 columns the help keeps a space between its two columns', (t) => {
  // The app gives the help its width less a cell on each side.
  const { lastFrame } = render(<Help width={78} modeText="real" />)
  const lines = (lastFrame() ?? '').split('\n')
  const second = lines[0]!.indexOf('Loop')
  t.true(second > 30)
  const joined = lines.filter(
    (line) => line.length > second && line[second - 1] !== ' '
  )
  t.deepEqual(joined, [])

  t.regex(lastFrame() ?? '', /next scene, at a bar line +5 {2}8 {2}9/v)
})
