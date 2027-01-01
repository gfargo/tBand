import { copyTitle } from '@gfargo/tsoundkit/copies'
import { drumPadColors, PADS } from '@gfargo/tsoundkit/drums'
import type { LooperState } from '@gfargo/tsoundkit/looper'
import { appScreen, type MidiShow } from '@gfargo/tsoundkit/midi-input'
import { padForNote } from '../convert/from-midi.js'

/**
The controller's pads, in a color for each kind of drum they play.
*/
const PAD_COLORS = drumPadColors((note) => {
  const id = padForNote(note)
  return PADS.find((pad) => pad.id === id)
})

/**
What a controller with a screen shows of the band.
*/
export const controllerShow = ({
  loop,
  muted,
  song,
  track,
  sound,
}: {
  /**
  The looper's state. Undefined without one.
  */
  readonly loop: LooperState | undefined
  readonly muted: boolean
  readonly song: string
  /**
  What the selected track is: `bass`.
  */
  readonly track: string
  /**
  The name of that track's sound.
  */
  readonly sound: string
}): MidiShow => ({
  screen: appScreen(`${copyTitle('tBand')} ${track}`, {
    recording: loop === 'first' || loop === 'overdub',
    playing: loop === 'playing',
    muted,
    idle: loop === 'armed' ? 'ready to record' : song,
  }),
  picked: sound,
  pads: PAD_COLORS,
})
