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

/**
The one place that decides what a MIDI event does. Drum pads play the drums
track, so the pads and the keys of one keyboard play side by side; keys play
the selected track. tSoundKit tells them apart by the device's profile, or
for a device it doesn't know by the channel: 10 is pads. Knobs, faders and
the wheels do nothing.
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

    case 'control':
    case 'pitchBend': {
      return undefined
    }
  }
}
