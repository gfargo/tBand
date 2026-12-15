import path from 'node:path'
import process from 'node:process'
import { commandProblem } from '@gfargo/tsoundkit/players'
import { QUANTIZE_SETTINGS, quantizeProblem } from '@gfargo/tsoundkit/quantize'
import {
  loadSettings,
  SETTINGS_FILE,
  SHARED_SETTINGS,
  updateSettings,
  type ConfigPlaceOptions,
  type SettingValues,
} from '@gfargo/tsoundkit/settings'
import { undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import { outputNameProblem } from './audio/output.js'
import { parseKey, SCALE_MODES, type ScaleMode } from './music/theory.js'
import { configDirectory, MAX_TEMPO, MIN_TEMPO } from './song/song.js'

/**
What tBand reads from its settings file: the sound output and its latency,
shared with tPiano and tDrums, and the starting tempo, key, scale and grid
for a new song. tBand has no `player` for WAV files, so it leaves that one
alone.
*/
export const SETTINGS = {
  output: SHARED_SETTINGS.output,
  stream: SHARED_SETTINGS.stream,
  latency: SHARED_SETTINGS.latency,
  micLatency: 'number',
  mic: 'string',
  tempo: 'number',
  key: 'string',
  scale: 'string',
  quantize: QUANTIZE_SETTINGS.quantize,
  undo: 'number',
  volume: 'number',
  clickVolume: 'number',
  exportFolder: 'string',
  frameRate: 'number',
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
The flag that sets the same thing as a setting.
*/
export const flagName = (name: string): string =>
  name.replaceAll(/[A-Z]/gv, (letter) => `-${letter.toLowerCase()}`)

const range =
  (min: number, max: number, integer = false) =>
  (value: number): string | undefined =>
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!integer || Number.isSafeInteger(value))
      ? undefined
      : `must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}`

type Check<T> = (value: T, platform: NodeJS.Platform) => string | undefined

/**
Why a value can't be used, worded to follow the flag's or setting's name;
nothing when it is fine.
*/
const CHECKS: { [K in SettingName]: Check<NonNullable<Settings[K]>> } = {
  output: (value, platform) =>
    outputNameProblem(value, platform)?.replace(/^--output /v, ''),
  stream: (value) =>
    commandProblem('--stream', value)?.replace(/^--stream /v, ''),
  latency: range(0, 2),
  micLatency: range(0, 2),
  mic: (value) => commandProblem('--mic', value)?.replace(/^--mic /v, ''),
  tempo: range(MIN_TEMPO, MAX_TEMPO),
  key: (value) =>
    parseKey(value) === undefined
      ? 'must be a key such as "C minor", "F#" or "Bb major"'
      : undefined,
  scale: (value) =>
    SCALE_MODES.includes(value as ScaleMode)
      ? undefined
      : `must be one of: ${SCALE_MODES.join(', ')}`,
  quantize: (value) => quantizeProblem(value)?.replace(/^--quantize /v, ''),
  undo: (value) => undoBudgetProblem(value)?.replace(/^--undo /v, ''),
  volume: range(0, 1),
  clickVolume: range(0, 1),
  exportFolder: (value) =>
    path.isAbsolute(value)
      ? undefined
      : 'must be a full path, starting from the top of the disk',
  frameRate: range(MIN_FRAME_RATE, MAX_FRAME_RATE),
}

/**
Why a setting's value can't be used, or nothing when it can.
*/
export const settingProblem = <K extends SettingName>(
  name: K,
  value: NonNullable<Settings[K]>,
  platform: NodeJS.Platform = process.platform
): string | undefined => CHECKS[name](value, platform)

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
  const loaded = loadSettings(file, SETTINGS)
  const values: Settings = {}
  const problems = [...loaded.problems]
  for (const [name, value] of Object.entries(loaded.values)) {
    const problem = settingProblem(
      name as SettingName,
      value as never,
      platform
    )
    if (problem === undefined) {
      Object.assign(values, { [name]: value })
    } else {
      problems.push(`"${name}" in ${file} ${problem}, so it was skipped`)
    }
  }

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
export const keptBroken = (backup: string): string =>
  `Kept the broken ${path.basename(backup, '.bak')} as ${path.basename(backup)}`
