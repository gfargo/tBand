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
import {
  MidiInput,
  type MidiDriver,
  type MidiInputEvent,
  type MidiInputListener,
} from '@gfargo/tsoundkit/midi-input'
import { detectPitch } from '@gfargo/tsoundkit/instrument'
import type { JamButton } from '@gfargo/tsoundkit/jam'
import { SampleVoice } from '../engine/voice.js'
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
  source: 'keys' as const,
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
A pad on a keyboard with pads, whatever channel it sends on.
*/
const drumPad = (
  note: number,
  { velocity = 80, channel = 9 } = {}
): MidiInputEvent => ({
  type: 'noteOn',
  device: 'Keys',
  channel,
  key: `midi 0 ${channel} ${note}`,
  note,
  source: 'pads',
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

test('pads play the drums while the keys play the selected track', (t) => {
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

test('what is a pad comes from the source, not the channel', (t) => {
  const { midi, controls } = playing(BASS)
  const keyOnTen: MidiInputEvent = {
    type: 'noteOn',
    ...from(36),
    channel: 9,
    velocity: 80,
  }
  t.deepEqual(midi(keyOnTen, drumPad(38, { channel: 0 })), [
    'on 1 36',
    'hit 0 snare',
  ])
  controls.dispose()
})

/**
A band played by a device that sends raw MIDI, through tSoundKit's own
listener.
*/
const plugged = (port: string, want?: string) => {
  let send: ((time: number, bytes: number[]) => void) | undefined
  const driver: MidiDriver = {
    Input: class {
      getPortCount() {
        return 1
      }

      getPortName() {
        return port
      }

      openPort() {}
      destroy() {}
      on(_: 'message', listener: typeof send) {
        send = listener
      }
    },
  }
  const played = playing(BASS)
  const input = new MidiInput(driver, { want })
  input.listen({
    event(event) {
      played.controls.handleMidi(event)
    },
  })
  return {
    ...played,
    input,
    /**
    Messages as hex, as in `90 24 28`.
    */
    raw(...messages: string[]) {
      for (const message of messages) {
        send?.(
          0,
          message.split(' ').map((byte) => Number.parseInt(byte, 16))
        )
      }

      return played.heard()
    },
    end() {
      input.close()
      played.controls.dispose()
    },
  }
}

// As a Launchkey MK3 49 sent them.
const LAUNCHKEY = 'Launchkey MK3 49 LKMK3 MIDI Out'

test('every pad of a Launchkey MK3 plays a drum, and its keys the bass', (t) => {
  const { raw, input, band, end } = plugged(LAUNCHKEY)
  t.deepEqual(input.devices, ['Launchkey MK3 49'])
  t.deepEqual(raw('90 24 28', '90 24 00', '90 54 14', '90 54 00'), [
    'on 1 36',
    'off 1 36',
    'on 1 84',
    'off 1 84',
  ])
  for (let note = 36; note <= 51; note++) {
    const hex = note.toString(16)
    const heard = raw(`99 ${hex} 30`, `a9 ${hex} 40`, `99 ${hex} 00`)
    t.is(heard.length, 1, `pad ${note}`)
    t.true(heard[0]!.startsWith('hit 0 '), `pad ${note}`)
  }

  // Knobs, faders, the wheels and the transport buttons play nothing.
  t.deepEqual(
    raw('b0 15 37', 'b0 1c 10', 'b0 47 40', 'b0 4f 7f', 'b0 01 20', 'e0 00 50'),
    []
  )
  t.deepEqual(raw('bf 73 7f', 'bf 73 00'), [])
  t.is(band.looper.state, 'stopped')
  t.is(band.message, undefined)
  end()
})

test('the setting can leave a Launchkey its pads or its keys', (t) => {
  const keys = plugged(LAUNCHKEY, 'auto:keys')
  t.deepEqual(keys.raw('90 24 28', '99 24 30'), ['on 1 36'])
  keys.end()
  const pads = plugged(LAUNCHKEY, 'launchkey:pads')
  t.deepEqual(pads.raw('90 24 28', '99 24 30'), ['hit 0 kick'])
  pads.end()
})

test('a KeyStep on channel 10 plays notes, an unknown device drums', (t) => {
  const keystep = plugged('Arturia KeyStep 37')
  t.deepEqual(keystep.raw('99 24 30'), ['on 1 36'])
  keystep.end()
  const other = plugged('Some Pads')
  t.deepEqual(other.raw('99 24 30', '90 24 30'), ['hit 0 kick', 'on 1 36'])
  other.end()
})

test('a new sound ends the notes on its own track only', (t) => {
  const { band, midi, heard, controls } = playing(BASS)
  midi(on(40))
  band.selectTrack(LEAD)
  midi(pedal(true), on(72), on(76), off(76))
  controls.handleInput('.', inkKey({}))
  t.deepEqual(heard().toSorted(), ['off 3 72', 'off 3 76'])
  // An edited sound brought back does the same.
  band.trackState.sound.volume /= 2
  band.soundEdited()
  midi(on(79))
  controls.handleInput('.', inkKey({}))
  midi(on(81))
  t.true(band.bringBackEdited())
  t.deepEqual(heard(), ['off 3 81'])
  t.deepEqual(midi(pedal(false), off(72)), [])
  t.deepEqual(midi(off(40)), ['off 1 40'])
  controls.dispose()
})

test('play and a change of scene leave MIDI notes ringing, stop does not', (t) => {
  const { band, midi, heard, controls } = playing(BASS)
  band.record()
  midi(on(40), off(40))
  advance(band, 1.8)
  band.record()
  band.playStop()
  heard()
  const ends = () => heard().filter((each) => each === 'off 1 60')
  midi(on(60))
  band.playStop()
  t.deepEqual(ends(), [])
  band.goToScene(1)
  t.deepEqual(ends(), [])
  band.playStop()
  t.deepEqual(ends(), ['off 1 60'])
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
  const listeners = new Set<MidiInputListener>()
  return {
    midi: {
      devices,
      listen(next: MidiInputListener) {
        listeners.add(next)
        return () => {
          listeners.delete(next)
        }
      },
    } satisfies AppProps['midi'],
    listening: () => listeners.size > 0,
    send(event: MidiInputEvent) {
      for (const listener of listeners) {
        listener.event?.(event)
      }
    },
    plugIn(name: string) {
      devices.push(name)
      for (const listener of listeners) {
        listener.devices?.({ connected: [name], gone: [] })
      }
    },
    pullOut(name: string) {
      devices.splice(devices.indexOf(name), 1)
      for (const listener of listeners) {
        listener.devices?.({ connected: [], gone: [name] })
      }
    },
    fail(text: string) {
      for (const listener of listeners) {
        listener.problem?.(text)
      }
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
  for (const value of [
    'auto',
    'off',
    'keystep',
    'auto:keys',
    'launchkey:keys+pads',
  ]) {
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

const pressing = (controls: Controls, band: Band) => (button: JamButton) => {
  controls.pressButton(button)
  advance(band, 0.05)
}

test('the buttons of a controller work the loop', (t) => {
  const { band, midi, controls } = playing(LEAD)
  const press = pressing(controls, band)
  press('loop')
  t.is(band.message, 'No loop yet: Record starts one')
  press('record')
  t.is(band.looper.state, 'armed')
  press('loop')
  t.is(band.message, 'Play a note to start recording')
  t.is(band.looper.state, 'armed')
  midi(on(60))
  midi(off(60))
  t.is(band.looper.state, 'first')
  advance(band, 1.8)
  // Closes the take, and doesn't go on recording over it.
  press('loop')
  t.is(band.looper.state, 'playing')
  t.is(band.song.loopTicks, 384)
  press('play')
  t.is(band.looper.state, 'playing')
  press('record')
  t.is(band.looper.state, 'overdub')
  press('loop')
  t.is(band.looper.state, 'playing')
  press('stop')
  t.is(band.looper.state, 'stopped')
  press('stop')
  t.is(band.looper.state, 'stopped')
  press('restart')
  t.is(band.looper.state, 'playing')
  press('stop')
  press('loop')
  t.is(band.looper.state, 'playing')
  press('undo')
  t.is(trackEvents(band.trackState).length, 0)
  controls.dispose()
})

test('Record ends the first take, and a cleared track comes back with Undo', (t) => {
  const { band, midi, controls } = playing(LEAD)
  const press = pressing(controls, band)
  press('record')
  midi(on(60))
  midi(off(60))
  advance(band, 1.8)
  press('record')
  t.is(band.looper.state, 'playing')
  t.is(trackEvents(band.trackState).length, 1)
  controls.clearHeld()
  t.is(trackEvents(band.trackState).length, 0)
  press('undo')
  t.is(trackEvents(band.trackState).length, 1)
  controls.dispose()
})

test('the buttons change the sound, the click, the grid and the mute', (t) => {
  const { band, controls } = playing(LEAD)
  const press = pressing(controls, band)
  const { name } = band.trackState.sound
  press('next')
  t.not(band.trackState.sound.name, name)
  press('previous')
  t.is(band.trackState.sound.name, name)
  controls.pressButton('nextTrack')
  t.is(band.track, 0)
  controls.pressButton('previousTrack')
  t.is(band.track, LEAD)
  press('click')
  t.true(band.song.metronome)
  const { quantize } = band.song
  press('quantize')
  t.not(band.song.quantize, quantize)
  press('mute')
  t.true(band.engine.muted)
  t.deepEqual(
    band.song.tracks.map(({ muted }) => muted),
    [false, false, false, false]
  )
  press('mute')
  t.false(band.engine.muted)
  controls.dispose()
})

/**
The note a band plays now, from half a second of it.
*/
const pitchOf = (band: Band) => {
  band.engine.render(Math.round(RATE * 0.2))
  const audio = band.engine.render(Math.round(RATE / 2))
  const left = audio.filter((_, index) => index % 2 === 0)
  return detectPitch(left, RATE)?.note
}

test('the pitch wheel bends the notes the keys play, not the letters', (t) => {
  const { band, controls } = playing(BASS)
  const wheel = (value: number) => {
    controls.handleMidi({
      type: 'pitchBend',
      device: 'Keys',
      channel: 0,
      value,
    })
  }

  controls.handleMidi(on(45))
  t.is(pitchOf(band), 45)
  wheel(1)
  t.is(pitchOf(band), 47)
  wheel(-1)
  t.is(pitchOf(band), 43)
  controls.handleMidi(off(45))
  pitchOf(band)
  band.keyDown('a')
  const straight = pitchOf(band)
  wheel(0)
  t.is(pitchOf(band), straight)
  controls.dispose()
})

test('a slice bends without a jump, and a loop plays it sample for sample', (t) => {
  const wave = Float32Array.from(
    { length: 4410 },
    (_, index) => Math.sin((2 * Math.PI * 440 * index) / RATE) * 0.5
  )
  const play = (rates: number[]) => {
    const voice = new SampleVoice(wave, {
      gain: 1,
      pan: 0,
      pad: '60',
      loopFrom: 0,
    })
    const left = new Float32Array(rates.length * 32)
    for (const [index, rate] of rates.entries()) {
      voice.render(left, new Float32Array(left.length), index * 32, 32, rate)
    }

    return left
  }

  const plain = play(Array.from({ length: 200 }, () => 1))
  t.is(plain[4410 + 7], wave[7])
  const bent = play(
    Array.from({ length: 800 }, (_, index) => (index < 20 ? 1 : 2 ** (2 / 12)))
  )
  t.is(detectPitch(bent.subarray(4000), RATE)?.note, 71)
  let jump = 0
  for (let index = 1; index < bent.length; index++) {
    jump = Math.max(jump, Math.abs(bent[index]! - bent[index - 1]!))
  }

  t.true(jump < (0.5 * 2 * Math.PI * 520) / RATE)
})

test('the header says which app the controller plays, and a muted band', (t) => {
  const info = {
    state: 'stopped' as const,
    tempo: 96,
    songKey: 'C minor',
    scale: 'pentatonic',
    quantize: '1/8',
    metronome: false,
    midi: ['Launchkey'],
  }
  const text = (more: { playingOn?: string; muted?: boolean }) =>
    headerParts({ ...info, ...more })
      .map((part) => part.text)
      .join(' ')
  t.true(text({ playingOn: 'tbass' }).includes('midi: on tbass'))
  t.true(text({}).includes('midi: Launchkey'))
  t.false(text({}).includes('muted'))
  t.true(text({ muted: true }).includes('muted'))
})
