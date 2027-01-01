import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { writeFileAtomic } from '@gfargo/tsoundkit/autosave'
import {
  gridTicks,
  isQuantize,
  type Quantize,
} from '@gfargo/tsoundkit/quantize'
import {
  configDirectory as sharedConfigDirectory,
  type ConfigPlaceOptions,
} from '@gfargo/tsoundkit/settings'
import type { PadId } from '../drums/pads.js'
import { cloneSound, TRACK_KINDS, type Sound } from '../engine/patch.js'
import {
  moveToKey,
  SCALE_MODES,
  type Key,
  type ScaleMode,
} from '../music/theory.js'
import { LIBRARY } from '../sounds/library.js'
import { sanitizeSound } from '../sounds/sanitize.js'

/**
Ticks per quarter note.
*/
export const PPQ = 96

export const BEATS_PER_BAR = 4

export const BAR_TICKS = PPQ * BEATS_PER_BAR

/**
The tempos tBand plays at, in beats per minute.
*/
export const MIN_TEMPO = 40
export const MAX_TEMPO = 240

/**
How far each eighth's second sixteenth moves, as the percentage of the
eighth before it: 50 plays straight, 66 is close to a triplet shuffle and 75
is as hard as it goes.
*/
export const MIN_SWING = 50
export const MAX_SWING = 75

/**
A swing amount brought into range, from MIN_SWING to MAX_SWING.
*/
export const clampSwing = (swing: number): number =>
  Number.isFinite(swing)
    ? Math.min(MAX_SWING, Math.max(MIN_SWING, swing))
    : MIN_SWING

/**
Ticks in an eighth note: the two sixteenths that swing moves apart.
*/
const SWING_PAIR = PPQ / 2

/**
Where a tick plays with swing. In each eighth, the second sixteenth moves
from halfway to `swing` percent of the way through, and the ticks around it
move in proportion, so the beats and eighths stay where they are and nothing
changes order.
*/
export const swingTick = (tick: number, swing: number): number => {
  if (swing <= MIN_SWING) {
    return tick
  }

  const start = Math.floor(tick / SWING_PAIR) * SWING_PAIR
  const at = tick - start
  const half = SWING_PAIR / 2
  const off = (SWING_PAIR * clampSwing(swing)) / 100
  return (
    start +
    (at < half
      ? (at * off) / half
      : off + ((at - half) * (SWING_PAIR - off)) / half)
  )
}

/**
The tick a note played with swing stands for: `swingTick` the other way,
so a note played on the swung sixteenth records as the sixteenth itself.
*/
export const unswingTick = (tick: number, swing: number): number => {
  if (swing <= MIN_SWING) {
    return tick
  }

  const start = Math.floor(tick / SWING_PAIR) * SWING_PAIR
  const at = tick - start
  const half = SWING_PAIR / 2
  const off = (SWING_PAIR * clampSwing(swing)) / 100
  return (
    start +
    (at < off
      ? (at * half) / off
      : half + ((at - off) * half) / (SWING_PAIR - off))
  )
}

/**
One recorded note, chord or drum hit.
*/
export type RecordedEvent = {
  /**
  Position in the loop, 0 to the loop's length in ticks.
  */
  tick: number
  /**
  How long it was held, in ticks (0 for drum hits).
  */
  length: number
  velocity: number
  /**
  MIDI notes, low to high (one for a melody note, several for a chord).
  */
  notes?: number[]
  pad?: PadId
  /**
  The loop pass it was recorded in. It plays back from the next pass on,
  so you don't hear it twice while recording.
  */
  cycle: number
}

/**
One pass of recording on a track. Undo removes the newest layer.
*/
export type Layer = {
  events: RecordedEvent[]
  /**
  Kept in the song but not played, exported or bounced.
  */
  muted?: boolean
}

export type TrackState = {
  sound: Sound
  layers: Layer[]
  muted: boolean
  soloed: boolean
  /**
  Tone and space macros, 0-1 (0.5 = as the kit was made).
  */
  tone: number
  space: number
  /**
  Octave shift for the keys, -2 to +2.
  */
  octave: number
}

/**
One scene: a loop of its own, with its own layers on each track. The song
plays one scene at a time.
*/
export type Scene = {
  /**
  Loop length in ticks, 0 until the scene has a loop.
  */
  loopTicks: number
  /**
  Each track's layers, in track order.
  */
  layers: Layer[][]
}

/**
How many scenes a song can hold.
*/
export const MAX_SCENES = 8

export { QUANTIZE_STEPS, type Quantize } from '@gfargo/tsoundkit/quantize'

/**
The grid new songs start on, unless the settings file names another.
*/
export const DEFAULT_QUANTIZE: Quantize = '1/16'

/**
How far apart the grid lines are, in ticks (0 when off).
*/
export const quantizeTicks = (quantize: Quantize): number =>
  gridTicks(quantize, PPQ)

export type Song = {
  name: string
  tempo: number
  key: Key
  scale: ScaleMode
  /**
  Loop length in ticks, 0 until the first loop is recorded.
  */
  loopTicks: number
  quantize: Quantize
  /**
  How much the off-beat sixteenths swing, from MIN_SWING (straight) to
  MAX_SWING.
  */
  swing: number
  metronome: boolean
  /**
  Whether recorded notes move with the key when it changes. Drums never
  move.
  */
  followKey: boolean
  tracks: TrackState[]
  /**
  Every scene, in order. The one at `scene` plays: its loop length and
  layers live in `loopTicks` and each track's `layers` while it does, so
  its entry here is only brought up to date by `storeScene`. Read scenes
  with `sceneAt`.
  */
  scenes: Scene[]
  /**
  The scene that plays, counted from 0.
  */
  scene: number
}

export const newTrack = (sound: Sound): TrackState => ({
  sound: cloneSound(sound),
  layers: [],
  muted: false,
  soloed: false,
  tone: 0.5,
  space: 0.5,
  octave: 0,
})

export const newSong = (): Song => ({
  name: 'Untitled',
  tempo: 96,
  key: { root: 0, mode: 'minor' },
  scale: 'pentatonic',
  loopTicks: 0,
  quantize: DEFAULT_QUANTIZE,
  swing: MIN_SWING,
  metronome: true,
  followKey: true,
  tracks: TRACK_KINDS.map((kind) => newTrack(LIBRARY[kind][0]!)),
  scenes: [{ loopTicks: 0, layers: TRACK_KINDS.map(() => []) }],
  scene: 0,
})

/**
A scene as it stands: the one playing is read from the tracks.
*/
export const sceneAt = (song: Song, index: number): Scene | undefined =>
  index === song.scene
    ? {
        loopTicks: song.loopTicks,
        layers: song.tracks.map((track) => track.layers),
      }
    : song.scenes[index]

/**
Every scene as it stands, the one playing included.
*/
export const allScenes = (song: Song): Scene[] =>
  song.scenes.map((_, index) => sceneAt(song, index)!)

/**
Bring the playing scene's entry in `scenes` up to date.
*/
export const storeScene = (song: Song): void => {
  song.scenes[song.scene] = sceneAt(song, song.scene)!
}

/**
Make another scene the one that plays: its loop length and layers move
into the song and its tracks. The scene playing before is stored first.
*/
export const enterScene = (song: Song, index: number): void => {
  const scene = song.scenes[index]
  if (scene === undefined) {
    return
  }

  storeScene(song)
  song.scene = index
  song.loopTicks = scene.loopTicks
  for (const [track, state] of song.tracks.entries()) {
    state.layers = scene.layers[track] ?? []
  }
}

/**
A copy of a scene's layers that shares nothing with it.
*/
export const copyScene = (scene: Scene): Scene => ({
  loopTicks: scene.loopTicks,
  layers: scene.layers.map((layers) =>
    layers.map((layer) => ({
      events: layer.events.map((event) => ({
        ...event,
        ...(event.notes && { notes: [...event.notes] }),
        cycle: -1,
      })),
      ...(layer.muted && { muted: true }),
    }))
  ),
})

/**
Change a song's key as the app does: with notes following the key, every
note and chord (not drum hits) in every scene moves to the same scale degree
in the new key.
*/
export const moveSongToKey = (song: Song, key: Key): void => {
  if (song.followKey) {
    const events = new Set(
      allScenes(song).flatMap((scene) =>
        scene.layers.flatMap((layers, track) =>
          song.tracks[track]?.sound.kind === 'drums'
            ? []
            : layers.flatMap((layer) => layer.events)
        )
      )
    )
    for (const event of events) {
      event.notes &&= event.notes.map((note) => moveToKey(note, song.key, key))
    }
  }

  song.key = key
}

/**
Whether a scene has anything recorded.
*/
export const sceneHasNotes = (scene: Scene): boolean =>
  scene.layers.some((layers) => layers.some((layer) => layer.events.length > 0))

/**
Every note recorded on a track, muted layers too.
*/
export const trackEvents = (track: TrackState): RecordedEvent[] =>
  track.layers.flatMap((layer) => layer.events)

/**
The notes a track plays: its layers that aren't muted.
*/
export const heardEvents = (track: TrackState): RecordedEvent[] =>
  track.layers.flatMap((layer) => (layer.muted ? [] : layer.events))

/**
Whether anything is recorded, in any scene.
*/
export const hasNotes = (song: Song): boolean =>
  song.tracks.some((track) => trackEvents(track).length > 0) ||
  song.scenes.some(
    (scene, index) => index !== song.scene && sceneHasNotes(scene)
  )

/**
Whether a track can be heard: not muted, and soloed if any track is.
*/
export const isAudible = (song: Song, track: TrackState): boolean =>
  !track.muted && (track.soloed || song.tracks.every((each) => !each.soloed))

/**
Where tBand 0.6 and earlier kept its files, on every platform:
`$XDG_CONFIG_HOME/tband`, or `~/.config/tband`.
*/
export const legacyConfigDirectory = ({
  environment = process.env,
  platform = process.platform,
  home = os.homedir(),
}: ConfigPlaceOptions = {}): string => {
  const join = platform === 'win32' ? path.win32.join : path.posix.join
  const xdg = environment['XDG_CONFIG_HOME']
  return join(
    xdg === undefined || xdg === '' ? join(home, '.config') : xdg,
    'tband'
  )
}

const holdsFiles = (directory: string): boolean => {
  try {
    return fs.readdirSync(directory).length > 0
  } catch {
    return false
  }
}

/**
Where songs, kits, recordings and settings live: the platform's config
folder (`$XDG_CONFIG_HOME/tband` where that is set, otherwise
`~/.config/tband` on Linux, `~/Library/Application Support/tband` on macOS
and `%APPDATA%\tband` on Windows). On macOS and Windows tBand used to use
`~/.config/tband`; while that folder holds files and the new one doesn't,
tBand keeps using it, so nothing saved there goes missing.
*/
export const configDirectory = (options: ConfigPlaceOptions = {}): string => {
  const current = sharedConfigDirectory('tband', options)
  const legacy = legacyConfigDirectory(options)
  return legacy !== current && !holdsFiles(current) && holdsFiles(legacy)
    ? legacy
    : current
}

export const songsDirectory = (): string =>
  path.join(configDirectory(), 'songs')

export const SONG_VERSION = 1

const savedLayers = (layers: readonly Layer[]) =>
  layers
    .filter((layer) => layer.events.length > 0)
    .map((layer) => ({
      // Every recorded note plays from the first pass after loading.
      events: layer.events.map((event) => ({ ...event, cycle: -1 })),
      // Left out unless set, so songs read the same in older versions.
      ...(layer.muted && { muted: true }),
    }))

export const serializeSong = (song: Song): string => {
  type SavedSong = Omit<Song, 'scenes' | 'scene'> & {
    version: number
    app: 'tband'
    scene?: number
    scenes?: Scene[]
  }
  const { scenes, scene, ...rest } = song
  const saved: SavedSong = {
    app: 'tband',
    version: SONG_VERSION,
    ...rest,
    // The playing scene is in the tracks, as in a song with no scenes, so
    // older versions open it.
    tracks: song.tracks.map((track) => ({
      ...track,
      layers: savedLayers(track.layers),
    })),
    // A song with one scene is saved as before.
    ...(scenes.length > 1 && {
      scene,
      scenes: allScenes(song).map((each) => ({
        loopTicks: each.loopTicks,
        layers: each.layers.map((layers) => savedLayers(layers)),
      })),
    }),
  }
  return JSON.stringify(saved, undefined, 1)
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
A saved number, or the fallback where it is missing, zero or not a number.
*/
const numberOr = (value: unknown, fallback: number): number => {
  const number = Number(value)
  return number === 0 || Number.isNaN(number) ? fallback : number
}

export type SongDefaults = {
  /**
  The grid for a song that doesn't name its own.
  */
  quantize?: Quantize
}

/**
Read a track's saved layers, keeping the notes that make sense.
*/
const parseLayers = (saved: unknown[]): Layer[] =>
  saved.filter(isObject).map((layer) => ({
    events: (Array.isArray(layer['events']) ? layer['events'] : [])
      .filter(isObject)
      .filter(
        (event) =>
          typeof event['tick'] === 'number' &&
          (Array.isArray(event['notes']) || typeof event['pad'] === 'string')
      )
      .map((event) => ({
        tick: Math.max(0, event['tick'] as number),
        length: Math.max(0, numberOr(event['length'], 0)),
        velocity: Math.min(1, Math.max(0, numberOr(event['velocity'], 0.8))),
        ...(Array.isArray(event['notes'])
          ? {
              notes: (event['notes'] as unknown[])
                .filter((note): note is number => typeof note === 'number')
                .map((note) => Math.min(127, Math.max(0, Math.round(note)))),
            }
          : { pad: event['pad'] as PadId }),
        cycle: -1,
      })),
    ...(layer['muted'] === true && { muted: true }),
  }))

/**
Read a saved song's own settings: its name, tempo, key, scale, loop and
grid, and the switches.
*/
const readSettings = (
  song: Song,
  data: Record<string, unknown>,
  defaults: SongDefaults
): void => {
  if (typeof data['name'] === 'string') {
    song.name = data['name']
  }

  if (typeof data['tempo'] === 'number') {
    song.tempo = Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, data['tempo']))
  }

  const { key } = data
  if (
    isObject(key) &&
    typeof key['root'] === 'number' &&
    (key['mode'] === 'major' || key['mode'] === 'minor')
  ) {
    song.key = {
      root: ((Math.round(key['root']) % 12) + 12) % 12,
      mode: key['mode'],
    }
  }

  const scale = SCALE_MODES.find((mode) => mode === data['scale'])
  if (scale !== undefined) {
    song.scale = scale
  }

  if (typeof data['loopTicks'] === 'number' && data['loopTicks'] >= 0) {
    song.loopTicks = Math.round(data['loopTicks'])
  }

  if (isQuantize(data['quantize'])) {
    song.quantize = data['quantize']
  } else if (defaults.quantize !== undefined) {
    song.quantize = defaults.quantize
  }

  if (typeof data['swing'] === 'number') {
    song.swing = clampSwing(data['swing'])
  }

  if (typeof data['metronome'] === 'boolean') {
    song.metronome = data['metronome']
  }

  // Songs saved before this setting follow the key, as new ones do.
  if (typeof data['followKey'] === 'boolean') {
    song.followKey = data['followKey']
  }
}

/**
Read what a saved song says of each track: its sound, macros, octave, mute
and layers.
*/
const readTracks = (song: Song, tracks: unknown): void => {
  if (!Array.isArray(tracks)) {
    return
  }

  for (const [index, kind] of TRACK_KINDS.entries()) {
    const saved: unknown = tracks[index]
    if (!isObject(saved)) {
      continue
    }

    const track = song.tracks[index]!
    const { sound } = saved
    if (isObject(sound) && sound['kind'] === kind) {
      // Fill any setting a newer or older version left out, and any that
      // can't be used.
      track.sound = sanitizeSound(
        sound,
        LIBRARY[kind].find((item) => item.name === sound['name']) ??
          LIBRARY[kind][0]!
      )
    }

    for (const field of ['tone', 'space'] as const) {
      if (typeof saved[field] === 'number') {
        track[field] = Math.min(1, Math.max(0, saved[field]))
      }
    }

    if (typeof saved['octave'] === 'number') {
      track.octave = Math.min(2, Math.max(-2, Math.round(saved['octave'])))
    }

    track.muted = saved['muted'] === true
    track.soloed = saved['soloed'] === true
    if (Array.isArray(saved['layers'])) {
      track.layers = parseLayers(saved['layers'])
    }
  }
}

/**
Read a saved song's scenes, or make one of the tracks as they stand.
*/
const readScenes = (song: Song, data: Record<string, unknown>): void => {
  song.scenes = [
    {
      loopTicks: song.loopTicks,
      layers: song.tracks.map((track) => track.layers),
    },
  ]
  song.scene = 0
  const { scenes } = data
  if (!Array.isArray(scenes)) {
    return
  }

  const read = scenes
    .filter(isObject)
    .slice(0, MAX_SCENES)
    .map((scene) => ({
      loopTicks:
        typeof scene['loopTicks'] === 'number' && scene['loopTicks'] >= 0
          ? Math.round(scene['loopTicks'])
          : 0,
      layers: TRACK_KINDS.map((_, index) => {
        const layers: unknown = Array.isArray(scene['layers'])
          ? (scene['layers'] as unknown[])[index]
          : undefined
        return Array.isArray(layers) ? parseLayers(layers) : []
      }),
    }))
  if (read.length === 0) {
    return
  }

  const index =
    typeof data['scene'] === 'number'
      ? Math.min(read.length - 1, Math.max(0, Math.round(data['scene'])))
      : 0
  // The scenes hold the playing one too; the tracks' copy of it is for
  // older versions.
  song.scenes = read
  song.scene = index
  song.loopTicks = read[index]!.loopTicks
  for (const [track, state] of song.tracks.entries()) {
    state.layers = read[index]!.layers[track] ?? []
  }
}

/**
Read a saved song, keeping what makes sense and filling in the rest, so a
hand-edited file loads as far as it can. A song's own grid wins over
`defaults`.
*/
export const parseSong = (text: string, defaults: SongDefaults = {}): Song => {
  const data: unknown = JSON.parse(text)
  if (!isObject(data) || data['app'] !== 'tband') {
    throw new Error("This isn't a tBand song")
  }

  const song = newSong()
  readSettings(song, data, defaults)
  readTracks(song, data['tracks'])
  readScenes(song, data)
  return song
}

/**
Write a file whole or not at all (temp file beside it, fsync, rename), with
tSoundKit's writer. Kits use it too.
*/
export { writeFileAtomic } from '@gfargo/tsoundkit/autosave'

/**
Write a song in one step, as saving as you go does, so a crash or a closed
terminal never leaves half a file.
*/
export const saveSong = (song: Song, file: string): void => {
  writeFileAtomic(file, serializeSong(song))
}

export const loadSong = (file: string, defaults?: SongDefaults): Song =>
  parseSong(fs.readFileSync(file, 'utf8'), defaults)

/**
A file name for the song in the songs folder. A song saved before names
kept their letters in other scripts is still found under its old name.
*/
export const songFile = (name: string): string => {
  const file = path.join(songsDirectory(), `${fileSlug(name, 'untitled')}.json`)
  const old = path.join(songsDirectory(), `${asciiSlug(name, 'untitled')}.json`)
  return old !== file && !fs.existsSync(file) && fs.existsSync(old) ? old : file
}

/**
A name for a file: letters and digits, in any script and lower case, joined
by dashes, so "Mañana" is mañana and 夜曲 stays 夜曲. A name with none, such as
one of emoji, gets a short hash of itself, so two such names never share a
file.
*/
export const fileSlug = (name: string, fallback: string): string =>
  slugOf(name, /[^\p{Letter}\p{Mark}\p{Number}]+/gv, fallback)

/**
The file name songs had before names kept their letters in other scripts:
a-z and 0-9 only.
*/
const asciiSlug = (name: string, fallback: string): string =>
  slugOf(name, /[^\da-z]+/gv, fallback)

const slugOf = (name: string, drop: RegExp, fallback: string): string => {
  const slug = name
    .normalize('NFC')
    .toLowerCase()
    .replaceAll(drop, '-')
    .replaceAll(/^-|-$/gv, '')
  if (slug !== '') {
    return slug
  }

  return name.trim() === ''
    ? fallback
    : `${fallback}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`
}

/**
A name for a new jam that no saved song has yet, so quitting never writes
over another session's jam. `first` is the number to start from: two tBands
started together haven't saved anything yet, so each starts from its own.
*/
export const jamName = (now = new Date(), first = 1): string => {
  const pad = (value: number) => String(value).padStart(2, '0')
  const base = `Jam ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  let name = first === 1 ? base : `${base} ${first}`
  for (let count = first + 1; fs.existsSync(songFile(name)); count++) {
    name = `${base} ${count}`
  }

  return name
}

export const listSongs = (): string[] => {
  try {
    return fs
      .readdirSync(songsDirectory())
      .filter((file) => file.endsWith('.json'))
      .map((file) => path.join(songsDirectory(), file))
  } catch {
    return []
  }
}
