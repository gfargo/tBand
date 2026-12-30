import path from 'node:path'
import process from 'node:process'
import { parseScale } from '@gfargo/tsoundkit/scales'
import { quantizeReason, QUANTIZE_SETTINGS } from '@gfargo/tsoundkit/quantize'
import {
  ALL_SHARED_SETTINGS,
  loadSettings,
  rangeCheck,
  SETTINGS_FILE,
  SHARED_SETTING_CHECKS,
  SHARED_SETTINGS,
  updateSettings,
  type ConfigPlaceOptions,
  type SettingCheck,
  type SettingValues,
} from '@gfargo/tsoundkit/settings'
import { undoBudgetReason } from '@gfargo/tsoundkit/undo'
import { outputNameReason } from './audio/output.js'
import { LAYOUTS, type Layout } from './band/layout.js'
import { CONVERT_BARS_LIMIT } from './convert/to-song.js'
import { TRACK_KINDS, type Sound, type TrackKind } from './engine/patch.js'
import { parseKey, SCALE_MODES, type ScaleMode } from './music/theory.js'
import { LIBRARY } from './sounds/library.js'
import { soundsFor } from './sounds/user-kits.js'
import {
  configDirectory,
  MAX_SWING,
  MAX_TEMPO,
  MIN_SWING,
  MIN_TEMPO,
} from './song/song.js'
import { ROLL_SETTINGS, type RollSetting } from './ui/roll-layout.js'
import { THEME_SETTINGS, type ThemeSetting } from './ui/theme.js'

/**
The setting that names the sound a new song starts with on a track:
`drumsKit`, `bassKit`, `chordsKit` or `leadKit`.
*/
export const kitSetting = <K extends TrackKind>(kind: K): `${K}Kit` =>
  `${kind}Kit`

/**
What tBand reads from its settings file: the sound output and its latency,
shared with tPiano and tDrums; how a new song starts (tempo, key, scale,
grid, swing and a kit for each track); and how tBand looks and which keys
it plays with, and the keys it rebinds. tBand has no `player` for WAV files,
so a `player` in the file is warned about.
*/
export const SETTINGS = {
  output: SHARED_SETTINGS.output,
  stream: SHARED_SETTINGS.stream,
  latency: SHARED_SETTINGS.latency,
  playerBuffer: ALL_SHARED_SETTINGS.playerBuffer,
  keys: ALL_SHARED_SETTINGS.keys,
  micLatency: 'number',
  mic: 'string',
  tempo: 'number',
  key: 'string',
  scale: 'string',
  quantize: QUANTIZE_SETTINGS.quantize,
  swing: 'number',
  drumsKit: 'string',
  bassKit: 'string',
  chordsKit: 'string',
  leadKit: 'string',
  undo: 'number',
  volume: 'number',
  clickVolume: 'number',
  exportFolder: ALL_SHARED_SETTINGS.exportFolder,
  midi: ALL_SHARED_SETTINGS.midi,
  convertBars: 'number',
  frameRate: 'number',
  layout: 'string',
  theme: 'string',
  roll: 'string',
} as const

/**
How many times a second the screen redraws while the band plays, unless
the `frameRate` setting says otherwise, and the range it takes: lower for a
slow terminal or a remote session.
*/
export const DEFAULT_FRAME_RATE = 25
export const MIN_FRAME_RATE = 5
export const MAX_FRAME_RATE = 60

export type Settings = SettingValues<typeof SETTINGS>

export type SettingName = keyof typeof SETTINGS

/**
The settings file: `settings.json` in tBand's config folder.
*/
export const settingsFile = (options?: ConfigPlaceOptions): string =>
  path.join(configDirectory(options), SETTINGS_FILE)

/**
The flag that sets the same thing as a setting: `--mic-latency` for
`micLatency`, and `--bars` for `convertBars`, which only the convert
command and the Convert screen use.
*/
export const flagName = (name: string): string =>
  name === 'convertBars'
    ? 'bars'
    : name.replaceAll(/[A-Z]/gv, (letter) => `-${letter.toLowerCase()}`)

/**
The sound a kit setting names for a track: a built-in sound, one of your
own, or a slice set, as `tband kits` lists them, whatever the case.
*/
export const kitNamed = (kind: TrackKind, name: string): Sound | undefined =>
  soundsFor(kind).find(
    (sound) => sound.name.toLowerCase() === name.trim().toLowerCase()
  )

const kitCheck =
  (kind: TrackKind): SettingCheck<string> =>
  (value) =>
    kitNamed(kind, value) === undefined
      ? `must be one of: ${LIBRARY[kind].map((sound) => sound.name).join(', ')}, or a kit of your own (tband kits lists them)`
      : undefined

/**
A range check worded with its unit, such as `must be a number of beats per
minute from 40 to 240`: tSoundKit's rangeCheck decides, so the values it
takes are the same.
*/
const unitRangeCheck =
  (
    min: number,
    max: number,
    unit: string,
    { wholeNumber = false }: { wholeNumber?: boolean } = {}
  ): SettingCheck<number> =>
  (value) =>
    rangeCheck(min, max, { wholeNumber })(value) === undefined
      ? undefined
      : `must be ${wholeNumber ? 'a whole number' : 'a number'} of ${unit} from ${min} to ${max}`

const oneOf =
  (choices: readonly string[]): SettingCheck<string> =>
  (value) =>
    choices.includes(value)
      ? undefined
      : `must be one of: ${choices.join(', ')}`

type Checks = {
  [K in SettingName]: SettingCheck<NonNullable<Settings[K]>>
}

/**
Why a value can't be used, worded to follow the flag's or setting's name;
nothing when it is fine. The settings file and the flags go through the
same checks, so they always agree. The latency and the commands are checked
as every tSoundKit app checks them.
*/
const checksFor = (platform: NodeJS.Platform): Checks => ({
  output: (value) => outputNameReason(value, platform),
  stream: SHARED_SETTING_CHECKS.stream,
  latency: SHARED_SETTING_CHECKS.latency,
  playerBuffer: SHARED_SETTING_CHECKS.playerBuffer,
  keys: SHARED_SETTING_CHECKS.keys,
  micLatency: SHARED_SETTING_CHECKS.latency,
  mic: SHARED_SETTING_CHECKS.stream,
  tempo: unitRangeCheck(MIN_TEMPO, MAX_TEMPO, 'beats per minute'),
  key: (value) =>
    parseKey(value) === undefined && parseScale(value) === undefined
      ? 'must be a key such as "C minor" or "Bb major", a scale such as "D celtic", or an instrument such as "C harmonica"'
      : undefined,
  scale: oneOf(SCALE_MODES satisfies readonly ScaleMode[]),
  quantize: quantizeReason,
  swing: rangeCheck(MIN_SWING, MAX_SWING),
  drumsKit: kitCheck('drums'),
  bassKit: kitCheck('bass'),
  chordsKit: kitCheck('chords'),
  leadKit: kitCheck('lead'),
  undo: undoBudgetReason,
  volume: rangeCheck(0, 1),
  clickVolume: rangeCheck(0, 1),
  exportFolder: SHARED_SETTING_CHECKS.exportFolder,
  midi: SHARED_SETTING_CHECKS.midi,
  convertBars: unitRangeCheck(1, CONVERT_BARS_LIMIT, 'bars', {
    wholeNumber: true,
  }),
  frameRate: rangeCheck(MIN_FRAME_RATE, MAX_FRAME_RATE),
  layout: oneOf(LAYOUTS satisfies readonly Layout[]),
  theme: oneOf(THEME_SETTINGS satisfies readonly ThemeSetting[]),
  roll: oneOf(ROLL_SETTINGS satisfies readonly RollSetting[]),
})

/**
Why a setting's value can't be used, or nothing when it can.
*/
export const settingProblem = <K extends SettingName>(
  name: K,
  value: NonNullable<Settings[K]>,
  platform: NodeJS.Platform = process.platform
): string | undefined => checksFor(platform)[name](value)

/**
The sound a new song starts with on each track, in track order, from the
kit settings; undefined leaves a track on its first sound.
*/
export const startingSounds = (settings: Settings): Array<Sound | undefined> =>
  TRACK_KINDS.map((kind) => {
    const name = settings[kitSetting(kind)]
    return name === undefined ? undefined : kitNamed(kind, name)
  })

export type ReadSettings = {
  values: Settings
  /**
  One line for each thing in the file that was skipped.
  */
  problems: string[]
}

/**
Read the settings file. A setting that can't be used is skipped with a
problem to show, so tBand still starts with the rest; a missing file reads
as no settings.
*/
export const readSettings = (
  file = settingsFile(),
  platform: NodeJS.Platform = process.platform
): ReadSettings => {
  const { values, problems } = loadSettings(file, SETTINGS, {
    checks: checksFor(platform),
    app: 'tBand',
  })
  return { values, problems }
}

/**
Change settings from inside tBand and keep the rest of the file. A file
that can't be read, such as one with a typo, is copied aside before it is
replaced: returns where the copy is, or nothing when there was no need.
Throws when the file can't be written.
*/
export const keepSettings = (
  changes: Settings,
  file = settingsFile()
): string | undefined => updateSettings(file, changes)

/**
The status line's word on a broken settings file kept aside, short enough
that the copy's name shows in a narrow window.
*/
export const keptBroken = (backup: string): string => {
  const copy = path.basename(backup)
  // For example settings.broken-20261218-093005.json was settings.json.
  const original = copy.replace(
    /\.broken-\d{8}-\d{6}(?:-\d+)?(?=\.[^.]+$)/v,
    ''
  )
  return `Kept the broken ${original} as ${copy}`
}
