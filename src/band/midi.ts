import type { MidiInputEvent } from '@gfargo/tsoundkit/midi-input'

/**
What an event from a MIDI device does in tBand.
*/
export type MidiAction =
  | {
      kind: 'play'
      key: string
      note: number
      velocity: number
      /**
      On the drums track, whichever track is selected.
      */
      drums: boolean
    }
  | { kind: 'letGo'; key: string }
  | { kind: 'pedal'; down: boolean }
  | { kind: 'bend'; semitones: number }

/**
How far the pitch wheel bends, each way, in semitones: what most synths do.
*/
export const BEND_RANGE = 2

/**
The one place that decides what a MIDI event does. Drum pads play the drums
track, so the pads and the keys of one keyboard play side by side; keys play
the selected track. tSoundKit tells them apart by the device's profile, or
for a device it doesn't know by the channel: 10 is pads. The pitch wheel
bends the notes the keys play. The mod wheel does nothing. The knobs, the
faders and the buttons are the jam's (see `followJam`).
*/
export const midiAction = (event: MidiInputEvent): MidiAction | undefined => {
  switch (event.type) {
    case 'noteOn': {
      const { key, note, velocity, source } = event
      return {
        kind: 'play',
        key,
        note,
        velocity,
        drums: source === 'pads',
      }
    }

    case 'noteOff': {
      return { kind: 'letGo', key: event.key }
    }

    case 'pedal': {
      return { kind: 'pedal', down: event.down }
    }

    case 'pitchBend': {
      return { kind: 'bend', semitones: event.value * BEND_RANGE }
    }

    case 'control': {
      return undefined
    }
  }
}
