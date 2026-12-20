import { setImmediate } from 'node:timers'
import type { Sound } from '../engine/patch.js'
import { heldSample } from '../engine/track.js'
import { allScenes, type Scene, type Song } from '../song/song.js'
import type { Band } from './band.js'

/**
How many notes of a slice set are made ready at a time, between other work.
*/
const WARM_NOTES = 2

/**
The most notes made ready for each track: as many as a set's instrument
keeps.
*/
const WARM_MOST = 64

/**
A note of a track's slice set to make ready.
*/
export type WarmNote = { index: number; sound: Sound; note: number }

/**
The notes played on track `index` in any of the `scenes`.
*/
const notesPlayed = (scenes: readonly Scene[], index: number): Set<number> => {
  const played = new Set<number>()
  for (const scene of scenes) {
    for (const layer of scene.layers[index] ?? []) {
      for (const event of layer.events) {
        for (const note of event.notes ?? []) {
          played.add(note)
        }
      }
    }
  }

  return played
}

/**
The notes each track's recorded parts play from its slice set.
*/
export const notesToWarm = (song: Song): WarmNote[] => {
  const scenes = allScenes(song)
  const notes: WarmNote[] = []
  for (const [index, { sound }] of song.tracks.entries()) {
    if (sound.kind === 'drums' || sound.sampleSet === undefined) {
      continue
    }

    for (const note of [...notesPlayed(scenes, index)].slice(0, WARM_MOST)) {
      notes.push({ index, sound, note })
    }
  }

  return notes
}

/**
Pitch `notes` a few at a time, each in a turn of its own, for as long as
`current` says this warm-up is the latest. A track whose sound changed
meanwhile is left alone.
*/
export const warmNotes = (
  notes: WarmNote[],
  band: Pick<Band, 'engine' | 'song' | 'sampleRate'>,
  current: () => boolean
): void => {
  const step = () => {
    if (!current()) {
      return
    }

    for (const { index, sound, note } of notes.splice(0, WARM_NOTES)) {
      const source = band.engine.tracks[index]?.noteSamples
      if (source === undefined || band.song.tracks[index]?.sound !== sound) {
        continue
      }

      heldSample(source, sound, note, band.sampleRate)
    }

    if (notes.length > 0) {
      setImmediate(step)
    }
  }

  if (notes.length > 0) {
    setImmediate(step)
  }
}
