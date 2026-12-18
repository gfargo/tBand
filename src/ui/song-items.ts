import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import type { Band } from '../band/band.js'
import { pitchName } from '../music/theory.js'
import { fileSlug, listSongs, MIN_SWING, songsDirectory } from '../song/song.js'

/**
One line on the Song screen: a setting to change with ← → or an action to
run with Enter.
*/
export type SongItem = {
  label: string
  value: (band: Band) => string
  change?: (band: Band, direction: 1 | -1, big: boolean) => void
  action?: (band: Band) => void
  /**
  What Enter opens on the Song screen instead of running an action: a line
  to type the song's new name, or the list of saved songs.
  */
  opens?: 'rename' | 'browse'
}

/**
A count of the saved songs that reads the songs folder again when the
folder changes, and at most once a second otherwise (a folder's time can
miss a change made in the same instant), not every time the Song screen
draws.
*/
export const songCounter = (
  read: () => readonly string[] = listSongs,
  now: () => number = Date.now
): (() => number) => {
  let counted:
    | {
        directory: string
        modified: number
        at: number
        count: number
        checked: number
      }
    | undefined
  return () => {
    const directory = songsDirectory()
    const at = now()
    // The Song screen asks on every frame: look at the folder at most
    // every quarter second, not on every draw.
    if (counted?.directory === directory && at - counted.checked < 250) {
      return counted.count
    }

    let modified = -1
    try {
      modified = fs.statSync(directory).mtimeMs
    } catch {
      // No songs folder yet.
    }

    if (
      counted?.directory !== directory ||
      counted.modified !== modified ||
      at - counted.at >= 1000
    ) {
      counted = { directory, modified, at, count: read().length, checked: at }
    }

    counted.checked = at
    return counted.count
  }
}

const savedSongCount = songCounter()

export const timestamp = (): string =>
  new Date()
    .toISOString()
    .replaceAll(/[\-:]/gv, '')
    .replace('T', '-')
    .slice(0, 15)

/**
Where an export of the song goes, without its extension: the export folder
setting, or else the folder tBand was started in, named after the song as
its saved file is.
*/
export const exportBase = (band: Band): string =>
  path.resolve(
    band.exportFolder ?? process.cwd(),
    `tband-${fileSlug(band.song.name, 'untitled')}-${timestamp()}`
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
    label: 'Swing',
    value: (band) =>
      band.song.swing === MIN_SWING ? 'straight' : `${band.song.swing}%`,
    change(band, direction, big) {
      band.setSwing(band.song.swing + direction * (big ? 5 : 1))
    },
  },
  {
    label: 'Quantize',
    value: (band) => band.song.quantize,
    change(band, direction) {
      band.cycleQuantize(direction)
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
    label: 'Name',
    value: (band) => band.song.name,
    opens: 'rename',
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
      const count = savedSongCount()
      return count === 0
        ? 'no saved songs yet'
        : `${count} saved (Enter lists them)`
    },
    opens: 'browse',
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

/**
Whether Enter does something on the Song screen's row `item`: runs an
action or opens the name line or the song list. On a setting it does
nothing.
*/
export const songItemRuns = (item: number): boolean => {
  const row = SONG_ITEMS[item]
  return row?.action !== undefined || row?.opens !== undefined
}
