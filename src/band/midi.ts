import { DRUM_CHANNEL } from '@gfargo/tsoundkit/midi'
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
The one place that decides what a MIDI event does. Notes on channel 10, the
General MIDI drum channel that pads usually send on, play the drums track,
so the pads and the keys of one keyboard play side by side; every other
note plays the selected track. Knobs and the pitch wheel do nothing.
*/
export const midiAction = (event: MidiInputEvent): MidiAction | undefined => {
  switch (event.type) {
    case 'noteOn': {
      const { key, note, velocity, channel } = event
      return {
        kind: 'play',
        key,
        note,
        velocity,
        drums: channel === DRUM_CHANNEL,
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
