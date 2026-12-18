import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { Band } from '../band/band.js'
import type { EngineEvent } from '../engine/engine.js'
import { songToMidi } from '../song/export.js'
import {
  BAR_TICKS,
  parseSong,
  serializeSong,
  type RecordedEvent,
} from '../song/song.js'
import App, { layersFooter } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { layerCount } from '../ui/tracks.js'
import { advance, RATE } from './helpers.js'
import { parseMidi } from './midi-file.js'
import { inkKey, Keys, Screen } from './terminal.js'

const hit = (tick: number, pad: RecordedEvent['pad']): RecordedEvent => ({
  tick,
  length: 0,
  velocity: 0.8,
  pad,
  cycle: -1,
})

/**
A band with a one-bar loop and three drum layers: a kick, a snare and a hat.
*/
const layered = () => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.song.loopTicks = BAR_TICKS
  band.looper.addLayer(0, [hit(0, 'kick')])
  band.looper.addLayer(0, [hit(96, 'snare')])
  band.looper.addLayer(0, [hit(192, 'closedHat')])
  return band
}

const watchHits = (band: Band) => {
  const pads: string[] = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    if (event.type === 'hit') {
      pads.push(event.pad)
    }

    apply(event)
  }

  return pads
}

const passOf = (band: Band) => {
  const pads = watchHits(band)
  band.looper.play()
  // A bar at 120 BPM is two seconds.
  advance(band, 1.9)
  band.looper.stop()
  return pads
}

test('a muted layer stays in the song but doesn’t play', (t) => {
  const band = layered()
  band.muteLayer(1)
  t.is(band.message, 'Muted layer 2 of 3')
  t.is(band.song.tracks[0]!.layers.length, 3)
  t.true(band.song.tracks[0]!.layers[1]!.muted)
  t.deepEqual(passOf(band), ['kick', 'closedHat'])

  band.muteLayer(1)
  t.is(band.message, 'Unmuted layer 2 of 3')
  t.deepEqual(passOf(band), ['kick', 'snare', 'closedHat'])
})

test('← and → set a layer muted or on, saying so when it already is', (t) => {
  const band = layered()
  band.muteLayer(0, false)
  t.is(band.message, 'Layer 1 of 3 is already on')
  band.muteLayer(0, true)
  band.muteLayer(0, true)
  t.is(band.message, 'Layer 1 of 3 is already muted')
})

test('muting a layer while the loop plays takes effect on the next notes', (t) => {
  const band = layered()
  const pads = watchHits(band)
  band.looper.play()
  advance(band, 0.6)
  band.muteLayer(2)
  advance(band, 1.3)
  t.deepEqual(pads, ['kick', 'snare'])
})

test('any layer can be deleted, not only the newest', (t) => {
  const band = layered()
  band.deleteLayer(1)
  t.is(band.message, 'Deleted layer 2 of 3; Ctrl+Y brings it back')
  t.deepEqual(passOf(band), ['kick', 'closedHat'])
  band.deleteLayer(0)
  band.deleteLayer(0)
  t.is(band.message, 'Deleted layer 1 of 1; Ctrl+Y brings it back')
  band.deleteLayer(0)
  t.is(band.message, 'Nothing recorded on this track yet')
})

test('a deleted layer’s notes are no longer taken back by Backspace', (t) => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.record()
  advance(band, 0.1)
  band.keyDown('z')
  advance(band, 0.05)
  band.keyUp('z')
  advance(band, 1.8)
  band.record()
  // Overdub: the next pass is its own layer.
  advance(band, 0.5)
  band.keyDown('x')
  advance(band, 0.05)
  band.keyUp('x')
  advance(band, 2)
  band.record()
  const { layers } = band.song.tracks[0]!
  t.is(layers.length, 2)
  band.deleteLayer(1)
  band.undo()
  t.is(band.message, 'Took back Kick')
  t.is(layers.length, 0)
})

test('muted layers save with the song, and older songs load with every layer on', (t) => {
  const band = layered()
  band.muteLayer(1)
  const text = serializeSong(band.song)
  const saved = JSON.parse(text) as {
    tracks: Array<{ layers: Array<Record<string, unknown>> }>
  }
  t.deepEqual(
    saved.tracks[0]!.layers.map((layer) => layer['muted']),
    [undefined, true, undefined]
  )
  const loaded = parseSong(text)
  t.deepEqual(
    loaded.tracks[0]!.layers.map((layer) => layer.muted === true),
    [false, true, false]
  )

  // A song saved before layers could be muted.
  const old = parseSong(
    JSON.stringify({
      app: 'tband',
      version: 1,
      loopTicks: BAR_TICKS,
      tracks: [{ layers: [{ events: [hit(0, 'kick')] }] }],
    })
  )
  t.is(old.tracks[0]!.layers.length, 1)
  t.falsy(old.tracks[0]!.layers[0]!.muted)
})

test('MIDI export leaves out muted layers', (t) => {
  const band = layered()
  band.muteLayer(0)
  const drums = parseMidi(songToMidi(band.song)).tracks[1]!
  t.deepEqual(
    drums.notes.map((note) => note.note),
    [38, 42]
  )
})

test('the track row counts the layers that play', (t) => {
  t.is(layerCount({ layers: [] }), '')
  t.is(layerCount({ layers: [{ events: [] }] }), '')
  t.is(layerCount({ layers: [{ events: [], muted: true }] }), '0/1 layer')
  t.is(
    layerCount({ layers: [{ events: [] }, { events: [], muted: true }] }),
    '1/2 layers'
  )
})

test('the Layers screen picks, mutes and deletes a layer', (t) => {
  const band = layered()
  const controls = new Controls({ band })
  const press = (char: string, flags: Parameters<typeof inkKey>[0] = {}) => {
    controls.handleInput(char, inkKey(flags))
  }

  press(';')
  t.is(controls.getState().view, 'layers')
  // It starts on the newest take.
  t.is(controls.selectedLayer(), 2)
  press('', { upArrow: true })
  press('\r', { return: true })
  t.is(band.message, 'Muted layer 2 of 3')
  press('', { rightArrow: true })
  t.is(band.message, 'Unmuted layer 2 of 3')
  press('', { leftArrow: true })
  t.true(band.song.tracks[0]!.layers[1]!.muted)

  // Delete asks first, and any other key drops the question.
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Press Delete again to delete layer 2 of 3')
  press('', { upArrow: true })
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Press Delete again to delete layer 1 of 3')
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Deleted layer 1 of 3; Ctrl+Y brings it back')
  t.is(band.song.tracks[0]!.layers.length, 2)
  t.is(controls.selectedLayer(), 0)

  // Off the Layers screen, Delete still takes back the newest layer.
  press(';')
  t.is(controls.getState().view, 'play')
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Took back the last layer')
  t.is(band.song.tracks[0]!.layers.length, 1)
  controls.dispose()
})

test('on the Layers screen ← only mutes and → only turns on', (t) => {
  const band = layered()
  const controls = new Controls({ band })
  const press = (flags: Parameters<typeof inkKey>[0]) => {
    controls.handleInput('', inkKey(flags))
  }

  const muted = () => Boolean(band.song.tracks[0]!.layers[2]!.muted)
  controls.handleInput(';', inkKey({}))
  t.is(controls.getState().view, 'layers')
  // An unmuted layer: → leaves it on, ← mutes it.
  press({ rightArrow: true })
  t.false(muted())
  t.is(band.message, 'Layer 3 of 3 is already on')
  press({ leftArrow: true })
  t.true(muted())
  // A muted layer: ← leaves it muted, → turns it back on.
  press({ leftArrow: true })
  t.true(muted())
  t.is(band.message, 'Layer 3 of 3 is already muted')
  press({ rightArrow: true })
  t.false(muted())
  t.is(band.message, 'Unmuted layer 3 of 3')
  controls.dispose()
})

test('the Layers screen follows the track picked', (t) => {
  const band = layered()
  const controls = new Controls({ band, initialView: 'layers' })
  controls.handleInput('2', inkKey())
  t.is(band.track, 1)
  t.is(controls.selectedLayer(), 0)
  controls.handleInput('\r', inkKey({ return: true }))
  t.is(band.message, 'Nothing recorded on this track yet')
  controls.dispose()
})

test('help and the play footer name the Layers key', (t) => {
  const keys = HELP_SECTIONS.flatMap(([, rows]) => rows.map(([key]) => key))
  t.true(keys.includes(';'))
  for (const room of [54, 78, 98]) {
    t.true(layersFooter(room).length <= room, `fits ${room}`)
  }
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const showLayers = async (columns: number, rows: number) => {
  const screen = new Screen(columns, rows)
  const input = new Keys()
  const band = layered()
  band.muteLayer(1)
  const app = render(<App band={band} initialView="layers" />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: input as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await wait(50)
  const text = screen.last
  app.unmount()
  return text
}

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [56, 18],
] as const) {
  test.serial(`the Layers screen fits ${columns} by ${rows}`, async (t) => {
    const text = await showLayers(columns, rows)
    const lines = text.split('\n')
    t.true(lines.length <= rows)
    t.true(lines.every((line) => [...line].length <= columns))
    t.regex(text, /Layers Drums: 3 layers, 1 muted/v)
    t.regex(text, /2 {2}muted {2}1 hit/v)
    t.regex(text, /Delete remove/v)
    // The track rows leave out the kit and layer count when narrow.
    t.is(text.includes('2/3 layers'), columns >= 76)
  })
}
