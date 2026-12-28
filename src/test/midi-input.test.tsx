import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink'
import React from 'react'
import {
  eventually,
  FakeKeys,
  FakeScreen,
  inkKey,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import type {
  MidiInputEvent,
  MidiInputListener,
} from '@gfargo/tsoundkit/midi-input'
import { Band } from '../band/band.js'
import type { EngineEvent } from '../engine/engine.js'
import { readSettings, settingProblem } from '../settings.js'
import { trackEvents } from '../song/song.js'
import App, { type AppProps, type View } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { headerParts, fitParts, lineWidth } from '../ui/header.js'
import { helpPages, midiNote } from '../ui/help.js'
import { advance, RATE } from './helpers.js'

const DRUMS = 0
const BASS = 1
const CHORDS = 2
const LEAD = 3

/**
A band with the notes and hits its engine plays, as text: `on 3 60`.
*/
const listening = (track = LEAD) => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.selectTrack(track)
  const played: string[] = []
  const velocities: number[] = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    switch (event.type) {
      case 'noteOn': {
        played.push(`on ${event.track} ${event.note}`)
        velocities.push(event.velocity)
        break
      }

      case 'noteOff': {
        played.push(`off ${event.track} ${event.note}`)
        break
      }

      case 'hit': {
        played.push(`hit ${event.track} ${event.pad}`)
        velocities.push(event.velocity)
        break
      }

      case 'allOff':
      case 'click':
      case 'preview': {
        break
      }
    }

    apply(event)
  }

  /**
  What it has played since last asked.
  */
  const heard = () => {
    advance(band, 0.05)
    return played.splice(0)
  }

  return { band, heard, velocities }
}

const from = (note: number) => ({
  device: 'Keys',
  channel: 0,
  key: `midi 0 0 ${note}`,
  note,
})
const on = (note: number, velocity = 80): MidiInputEvent => ({
  type: 'noteOn',
  ...from(note),
  velocity,
})
const off = (note: number): MidiInputEvent => ({
  type: 'noteOff',
  ...from(note),
})
/**
A pad on a keyboard that sends its pads on channel 10.
*/
const drumPad = (note: number, velocity = 80): MidiInputEvent => ({
  type: 'noteOn',
  device: 'Keys',
  channel: 9,
  key: `midi 0 9 ${note}`,
  note,
  velocity,
})
const pedal = (down: boolean): MidiInputEvent => ({ type: 'pedal', down })

/**
Controls to send MIDI events and keys to.
*/
const playing = (track?: number, view?: View) => {
  const listened = listening(track)
  const controls = new Controls({ band: listened.band, initialView: view })
  return {
    ...listened,
    controls,
    midi(...events: MidiInputEvent[]) {
      for (const event of events) {
        controls.handleMidi(event)
      }

      return listened.heard()
    },
  }
}

test('a note track plays the note itself, as hard as it is struck', (t) => {
  const { band, midi, velocities, controls } = playing(BASS)
  // Outside C minor pentatonic, and the octave keys don't move it.
  band.shiftOctave(1)
  t.deepEqual(midi(on(61, 127), on(64, 1)), ['on 1 61', 'on 1 64'])
  t.deepEqual(velocities, [1, 1 / 127])
  t.is(band.lastPlayed[BASS], 'E4')
  t.deepEqual([...band.heldNotes()], [61, 64])
  t.deepEqual(midi(off(61), off(64)), ['off 1 61', 'off 1 64'])
  controls.dispose()
})

test('on the chords track each key is one note, and a letter leaves it be', (t) => {
  const { band, midi, heard, controls } = playing(CHORDS)
  t.deepEqual(midi(on(61), on(66)), ['on 2 61', 'on 2 66'])
  band.keyDown('z')
  const chord = heard()
  t.true(chord.length >= 3)
  t.true(chord.every((each) => each.startsWith('on ')))
  // The next chord ends the one before, not the MIDI keyboard's notes.
  band.keyDown('x')
  const next = heard()
  t.true(next.some((each) => each.startsWith('off ')))
  t.false(next.includes('off 2 61'))
  t.deepEqual(midi(off(61)), ['off 2 61'])
  controls.dispose()
})

test('on drums a note plays its General MIDI pad, and others nothing', (t) => {
  const { band, midi, controls } = playing(DRUMS)
  t.deepEqual(midi(on(36), off(36), on(40), off(40)), [
    'hit 0 kick',
    'hit 0 snare',
  ])
  // The Sound screen edits the pad played last, as with the letters.
  t.is(controls.getState().pad, 'snare')
  t.deepEqual(midi(on(60), off(60)), [])
  t.is(band.message, 'No drum pad on C4 (MIDI note 60)')
  controls.dispose()
})

test('channel 10 plays the drums while the keys play the selected track', (t) => {
  const { band, midi, controls } = playing(BASS)
  t.deepEqual(midi(on(36), drumPad(36)), ['on 1 36', 'hit 0 kick'])
  t.is(band.track, BASS)
  t.is(band.lastPlayed[DRUMS], 'Kick')
  t.is(band.lastPlayed[BASS], 'C2')
  // A pad's note never sounds as a note, even with no pad for it here.
  t.deepEqual(midi(drumPad(60)), [])
  t.deepEqual(midi(off(36)), ['off 1 36'])
  controls.dispose()
})

test('pads and keys record in one pass, each taken back on its own track', (t) => {
  const { band, midi, controls } = playing(BASS)
  band.record()
  midi(drumPad(36), on(41), off(41))
  advance(band, 0.4)
  midi(drumPad(38))
  advance(band, 1.4)
  band.record()
  const events = (track: number) => trackEvents(band.song.tracks[track]!)
  t.deepEqual(
    events(DRUMS).map(({ pad }) => pad),
    ['kick', 'snare']
  )
  t.deepEqual(
    events(BASS).map(({ notes }) => notes),
    [[41]]
  )
  // The snare was played last, but Backspace is for the selected track.
  band.undo()
  t.is(events(BASS).length, 0)
  t.is(events(DRUMS).length, 2)
  band.selectTrack(DRUMS)
  band.undo()
  t.deepEqual(
    events(DRUMS).map(({ pad }) => pad),
    ['kick']
  )
  controls.dispose()
})

test('a note ends on the track it started on', (t) => {
  const { midi, heard, band, controls } = playing(BASS)
  midi(on(40))
  controls.handleInput('4', inkKey({}))
  t.is(band.track, LEAD)
  t.deepEqual(heard(), [])
  t.deepEqual(midi(on(72)), ['on 3 72'])
  t.deepEqual(midi(off(40)), ['off 1 40'])
  controls.handleInput('1', inkKey({}))
  t.deepEqual(midi(off(72)), ['off 3 72'])
  controls.dispose()
})

test('the pedal holds notes let go until it comes up', (t) => {
  const { midi, controls } = playing()
  midi(pedal(true), on(60), on(64))
  t.deepEqual(midi(off(60)), [])
  // Struck again, the note held by the pedal starts over.
  t.deepEqual(midi(on(60)), ['off 3 60', 'on 3 60'])
  t.deepEqual(midi(off(60)), [])
  t.deepEqual(midi(pedal(false)), ['off 3 60'])
  t.deepEqual(midi(off(64)), ['off 3 64'])
  controls.dispose()
})

test('the pedal leaves drums and the letter keys alone', (t) => {
  const { band, midi, heard, controls } = playing(DRUMS)
  t.deepEqual(midi(pedal(true), on(36), off(36)), ['hit 0 kick'])
  band.selectTrack(LEAD)
  band.keyDown('z')
  t.is(heard().length, 1)
  band.keyUp('z')
  t.is(heard().length, 1)
  controls.dispose()
})

test('a note held by a letter and a MIDI key ends when both let go', (t) => {
  const { band, midi, heard, controls } = playing(LEAD)
  band.keyDown('z')
  const [first] = heard()
  const note = Number(first!.split(' ').at(-1))
  midi(on(note))
  band.keyUp('z')
  t.deepEqual(heard(), [])
  t.deepEqual(midi(off(note)), [`off 3 ${note}`])
  midi(on(note))
  band.keyDown('z')
  heard()
  t.deepEqual(midi(off(note)), [])
  band.keyUp('z')
  t.deepEqual(heard(), [`off 3 ${note}`])
  controls.dispose()
})

for (const [name, key] of [
  ['Esc', { input: '', flags: { escape: true } }],
  ['Ctrl+Z', { input: 'z', flags: { ctrl: true } }],
] as const) {
  test(`${name} lets go of every MIDI note, and the pedal`, (t) => {
    const { band, heard } = listening()
    let suspended = 0
    const controls = new Controls({
      band,
      onSuspend() {
        suspended++
      },
    })
    for (const event of [pedal(true), on(60), on(64), off(60)]) {
      controls.handleMidi(event)
    }

    heard()
    controls.handleInput(key.input, inkKey(key.flags))
    t.deepEqual(heard().toSorted(), ['off 3 60', 'off 3 64'])
    t.is([...band.heldKeys()].length, 0)
    t.is(suspended, name === 'Esc' ? 0 : 1)
    // Its own release has nothing left to end, and the pedal counts as up.
    controls.handleMidi(off(64))
    controls.handleMidi(on(67))
    controls.handleMidi(off(67))
    t.deepEqual(heard(), ['on 3 67', 'off 3 67'])
    controls.dispose()
  })
}

test('notes are recorded with their velocity, and taken back one by one', (t) => {
  const { band, midi, controls } = playing(BASS)
  band.record()
  midi(on(41, 127))
  advance(band, 0.45)
  // Selecting another track doesn't cut the note, or move it there.
  band.selectTrack(LEAD)
  advance(band, 0.4)
  midi(off(41))
  band.selectTrack(BASS)
  midi(on(43, 64), off(43))
  advance(band, 0.6)
  band.record()
  const [first, second, ...more] = trackEvents(band.song.tracks[BASS]!)
  t.is(more.length, 0)
  t.deepEqual(first?.notes, [41])
  t.is(first?.velocity, 1)
  // 0.9 of a second at 120 BPM and 96 ticks a beat, about.
  t.true(first!.length > 150 && first!.length < 200, String(first!.length))
  t.deepEqual(second?.notes, [43])
  t.is(second?.velocity, 64 / 127)
  band.undo()
  t.is(band.message, 'Took back G2')
  t.is(trackEvents(band.song.tracks[BASS]!).length, 1)
  t.is(trackEvents(band.song.tracks[LEAD]!).length, 0)
  controls.dispose()
})

test('a note with the pedal down records for as long as it sounds', (t) => {
  const { band, midi, controls } = playing()
  band.record()
  midi(pedal(true), on(60), off(60))
  advance(band, 0.9)
  midi(pedal(false))
  advance(band, 0.6)
  band.record()
  const [note] = trackEvents(band.song.tracks[LEAD]!)
  t.true(note!.length > 150, String(note!.length))
  controls.dispose()
})

test('it only ever plays the track, whatever the screen', (t) => {
  for (const view of [
    'sound',
    'song',
    'convert',
    'layers',
    'scenes',
  ] as const) {
    const { midi, controls, band } = playing(LEAD, view)
    const before = controls.getState()
    t.deepEqual(midi(on(60), off(60)), ['on 3 60', 'off 3 60'], `on ${view}`)
    t.is(controls.getState(), before, `on ${view}`)
    t.is(band.message, undefined, `on ${view}`)
    controls.dispose()
  }
})

test('it plays behind the help, and types nothing in a name', (t) => {
  const { midi, controls } = playing(LEAD, 'song')
  controls.set({ naming: 'Night' })
  t.deepEqual(midi(on(60), off(60)), ['on 3 60', 'off 3 60'])
  t.is(controls.getState().naming, 'Night')
  controls.set({ naming: undefined, showHelp: true })
  t.deepEqual(midi(on(62), off(62)), ['on 3 62', 'off 3 62'])
  t.true(controls.getState().showHelp)
  controls.dispose()
})

test('a note drops a question waiting for a second press, as a letter does', (t) => {
  const { midi, controls } = playing()
  controls.handleInput('\\', inkKey({}))
  t.is(controls.getState().confirm, 'track')
  midi(on(60), off(60))
  t.is(controls.getState().confirm, undefined)
  controls.dispose()
})

/**
A MIDI keyboard the test plays, plugged in from the start or later.
*/
const fakeMidi = (...devices: string[]) => {
  let listener: MidiInputListener | undefined
  return {
    midi: {
      devices,
      listen(next: MidiInputListener) {
        listener = next
        return () => {
          listener = undefined
        }
      },
    } satisfies AppProps['midi'],
    listening: () => listener !== undefined,
    send(event: MidiInputEvent) {
      listener?.event?.(event)
    },
    plugIn(name: string) {
      devices.push(name)
      listener?.devices?.({ connected: [name], gone: [] })
    },
    pullOut(name: string) {
      devices.splice(devices.indexOf(name), 1)
      listener?.devices?.({ connected: [], gone: [name] })
    },
    fail(text: string) {
      listener?.problem?.(text)
    },
  }
}

test.serial(
  'the app plays it, and names it as it comes and goes',
  async (t) => {
    const keyboard = fakeMidi()
    const screen = new FakeScreen(100, 30)
    const band = new Band(RATE)
    band.selectTrack(LEAD)
    const app = render(<App band={band} midi={keyboard.midi} />, {
      stdout: screen as unknown as NodeJS.WriteStream,
      stdin: new FakeKeys() as unknown as NodeJS.ReadStream,
      stderr: screen as unknown as NodeJS.WriteStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    })
    const shows = async (text: string) =>
      eventually(() => screen.last.includes(text))
    t.true(await eventually(() => keyboard.listening()))
    keyboard.fail("Can't open KeyStep 37")
    t.true(await shows("! Can't open KeyStep 37"))
    keyboard.plugIn('KeyStep 37')
    t.true(await shows('midi: KeyStep 37'))
    t.true(await shows('KeyStep 37 connected'))
    t.deepEqual(band.recallProblems(), [])
    keyboard.send(on(73))
    t.true(await shows('played Db5'))
    keyboard.pullOut('KeyStep 37')
    t.true(await eventually(() => !screen.last.includes('midi: KeyStep')))
    app.unmount()
    t.false(keyboard.listening())
  }
)

test('the header drops the keyboard before anything of its own', (t) => {
  const parts = headerParts({
    state: 'stopped',
    tempo: 96,
    songKey: 'C minor',
    scale: 'pentatonic',
    quantize: '1/8',
    metronome: true,
    midi: ['Launchkey Mini MK3'],
  })
  const text = (width: number) =>
    fitParts(parts, width)
      .map((part) => part.text)
      .join(' ')
  const all = lineWidth(parts)
  t.true(text(all).includes('midi: Launchkey Mini MK3'))
  t.false(text(all - 1).includes('Launchkey'))
  t.true(text(all - 1).includes('click'))
})

test('the help names the keyboard, still on one page at 100 by 30', (t) => {
  // One line at 80 columns.
  t.true(midiNote(['KeyStep 37']).length <= 78)
  t.is(
    helpPages({ width: 98, height: 27, mode: 'native', midi: ['KeyStep 37'] }),
    1
  )
})

test('the midi setting takes auto, off or a name, but not nothing', (t) => {
  for (const value of ['auto', 'off', 'keystep']) {
    t.is(settingProblem('midi', value), undefined)
  }

  t.not(settingProblem('midi', ' '), undefined)
  const file = path.join(temporaryFolder('tband-'), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ midi: 'keystep' }))
  t.deepEqual(readSettings(file), {
    values: { midi: 'keystep' },
    problems: [],
  })
})
