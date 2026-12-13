import path from 'node:path'
import process from 'node:process'
import type { Band } from '../band/band.js'
import { pitchName } from '../music/theory.js'
import { hasNotes, listSongs, QUANTIZE_STEPS } from '../song/song.js'

/**
One line on the Song screen: a setting to change with ← → or an action to
run with Enter.
*/
export type SongItem = {
  label: string
  value: (band: Band) => string
  change?: (band: Band, direction: 1 | -1, big: boolean) => void
  action?: (band: Band) => void
}

export const timestamp = (): string =>
  new Date()
    .toISOString()
    .replaceAll(/[\-:]/gv, '')
    .replace('T', '-')
    .slice(0, 15)

const exportBase = (band: Band) =>
  path.resolve(
    process.cwd(),
    `tband-${band.song.name.toLowerCase().replaceAll(/[^\da-z]+/gv, '-')}-${timestamp()}`
  )

/**
Export and bounce write the scene playing: which, when there are others.
*/
const sceneNote = (band: Band): string =>
  band.song.scenes.length > 1 ? `scene ${band.song.scene + 1}, ` : ''

export const SONG_ITEMS: readonly SongItem[] = [
  {
    label: 'Key',
    value: (band) => pitchName(band.song.key.root, false),
    change(band, direction) {
      const { key } = band.song
      band.setKey({ ...key, root: (key.root + direction + 12) % 12 })
    },
  },
  {
    label: 'Mode',
    value: (band) => band.song.key.mode,
    change(band) {
      const { key } = band.song
      band.setKey({ ...key, mode: key.mode === 'major' ? 'minor' : 'major' })
    },
  },
  {
    label: 'Notes',
    value: (band) =>
      band.song.followKey ? 'move with the key' : 'stay as played',
    change(band) {
      band.toggleFollowKey()
    },
  },
  {
    label: 'Scale',
    value: (band) => band.song.scale,
    change(band) {
      band.cycleScale()
    },
  },
  {
    label: 'Tempo',
    value: (band) => `${band.song.tempo} BPM`,
    change(band, direction, big) {
      band.setTempo(band.song.tempo + direction * (big ? 5 : 1))
    },
  },
  {
    label: 'Quantize',
    value: (band) => band.song.quantize,
    change(band, direction) {
      const index = QUANTIZE_STEPS.indexOf(band.song.quantize)
      band.song.quantize =
        QUANTIZE_STEPS[
          (index + direction + QUANTIZE_STEPS.length) % QUANTIZE_STEPS.length
        ]!
    },
  },
  {
    label: 'Metronome',
    value: (band) => (band.song.metronome ? 'on' : 'off'),
    change(band) {
      band.toggleMetronome()
    },
  },
  {
    label: 'Save song',
    value: (band) => path.basename(band.songPath()),
    action(band) {
      band.save()
    },
  },
  {
    label: 'Open song',
    value() {
      const songs = listSongs()
      return songs.length === 0
        ? 'no saved songs yet'
        : `${songs.length} saved (Enter opens the next)`
    },
    action(band) {
      if (listSongs().length === 0) {
        band.say('No saved songs yet')
        return
      }

      // Keep what's been played: opening another song replaces this one.
      const saved = hasNotes(band.song) ? band.save() : undefined
      const songs = listSongs().toSorted()
      const current = songs.indexOf(band.songPath())
      const next = songs[(current + 1) % songs.length]!
      if (next === saved) {
        band.say(`Saved ${path.basename(saved)}; no other songs to open`)
        return
      }

      band.load(next)
      if (saved !== undefined) {
        band.say(`Saved ${path.basename(saved)} and opened ${band.song.name}`)
      }
    },
  },
  {
    label: 'Export MIDI',
    value: (band) => `${sceneNote(band)}one pass, a track per part`,
    action(band) {
      if (band.song.loopTicks === 0) {
        band.say('Record a loop first')
        return
      }

      band.exportMidi(`${exportBase(band)}.mid`)
    },
  },
  {
    label: 'Bounce WAV',
    value: (band) => `${sceneNote(band)}two passes with effects`,
    action(band) {
      if (band.song.loopTicks === 0) {
        band.say('Record a loop first')
        return
      }

      void band.bounceWav(`${exportBase(band)}.wav`)
    },
  },
  {
    label: 'Save kit',
    value: (band) => `save ${band.trackState.sound.name} as your own`,
    action(band) {
      const { sound } = band.trackState
      const name = sound.user ? sound.name : `${sound.name} (mine)`
      band.saveKit(name)
    },
  },
]
