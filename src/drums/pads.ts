/**
The twelve pads: what each one plays and which key plays it. The keyboard
layout is a 4 x 3 block under the left hand, like a pad controller:

  Q Rim      W Cowbell  E Ride     R Crash
  A Clap     S Low tom  D Mid tom  F High tom
  Z Kick     X Snare    C Hat      V Open hat
*/

export type PadId =
  | 'kick'
  | 'snare'
  | 'clap'
  | 'rim'
  | 'closedHat'
  | 'openHat'
  | 'lowTom'
  | 'midTom'
  | 'highTom'
  | 'crash'
  | 'ride'
  | 'cowbell'

export type PadFamily = 'kick' | 'snare' | 'hat' | 'tom' | 'cymbal' | 'perc'

export type Pad = {
  id: PadId
  name: string
  /**
  Short label for narrow layouts.
  */
  short: string
  key: string
  family: PadFamily
  /**
  General MIDI drum note, used when exporting a pattern as MIDI.
  */
  midi: number
  pan: number
  level: number
  chokeGroup?: string
  /**
  File names (without extension) that `--samples` matches for this pad.
  */
  aliases: string[]
}

/**
Pads in track order: the order of rows in the step sequencer.
*/
export const PADS: readonly Pad[] = [
  {
    id: 'kick',
    name: 'Kick',
    short: 'KK',
    key: 'z',
    family: 'kick',
    midi: 36,
    pan: 0,
    level: 1,
    aliases: ['kick', 'bd', 'bassdrum', 'kickdrum'],
  },
  {
    id: 'snare',
    name: 'Snare',
    short: 'SN',
    key: 'x',
    family: 'snare',
    midi: 38,
    pan: 0,
    level: 0.85,
    aliases: ['snare', 'sd', 'snaredrum'],
  },
  {
    id: 'clap',
    name: 'Clap',
    short: 'CP',
    key: 'a',
    family: 'snare',
    midi: 39,
    pan: -0.1,
    level: 0.75,
    aliases: ['clap', 'cp', 'handclap'],
  },
  {
    id: 'rim',
    name: 'Rim',
    short: 'RM',
    key: 'q',
    family: 'snare',
    midi: 37,
    pan: 0.15,
    level: 0.6,
    aliases: ['rim', 'rimshot', 'rs', 'sidestick', 'stick'],
  },
  {
    id: 'closedHat',
    name: 'Hat',
    short: 'CH',
    key: 'c',
    family: 'hat',
    midi: 42,
    pan: 0.25,
    level: 0.55,
    chokeGroup: 'hat',
    aliases: ['closedhat', 'hat', 'hihat', 'ch', 'chh', 'closedhihat', 'hh'],
  },
  {
    id: 'openHat',
    name: 'Open hat',
    short: 'OH',
    key: 'v',
    family: 'hat',
    midi: 46,
    pan: 0.25,
    level: 0.5,
    chokeGroup: 'hat',
    aliases: ['openhat', 'oh', 'ohh', 'openhihat'],
  },
  {
    id: 'lowTom',
    name: 'Low tom',
    short: 'LT',
    key: 's',
    family: 'tom',
    midi: 45,
    pan: -0.35,
    level: 0.75,
    aliases: ['lowtom', 'tomlow', 'lt', 'tom1', 'floortom'],
  },
  {
    id: 'midTom',
    name: 'Mid tom',
    short: 'MT',
    key: 'd',
    family: 'tom',
    midi: 47,
    pan: -0.05,
    level: 0.75,
    aliases: ['midtom', 'tommid', 'mt', 'tom2', 'tom'],
  },
  {
    id: 'highTom',
    name: 'High tom',
    short: 'HT',
    key: 'f',
    family: 'tom',
    midi: 50,
    pan: 0.25,
    level: 0.7,
    aliases: ['hightom', 'tomhigh', 'ht', 'tom3', 'hitom'],
  },
  {
    id: 'crash',
    name: 'Crash',
    short: 'CR',
    key: 'r',
    family: 'cymbal',
    midi: 49,
    pan: -0.3,
    level: 0.5,
    aliases: ['crash', 'cr', 'cymbal', 'crashcymbal'],
  },
  {
    id: 'ride',
    name: 'Ride',
    short: 'RD',
    key: 'e',
    family: 'cymbal',
    midi: 51,
    pan: 0.35,
    level: 0.45,
    aliases: ['ride', 'rd', 'ridecymbal'],
  },
  {
    id: 'cowbell',
    name: 'Cowbell',
    short: 'CB',
    key: 'w',
    family: 'perc',
    midi: 56,
    pan: 0.15,
    level: 0.5,
    aliases: ['cowbell', 'cb', 'bell', 'perc'],
  },
]

/**
Rows of the pad block as drawn on screen, top to bottom.
*/
export const PAD_ROWS: ReadonlyArray<readonly PadId[]> = [
  ['rim', 'cowbell', 'ride', 'crash'],
  ['clap', 'lowTom', 'midTom', 'highTom'],
  ['kick', 'snare', 'closedHat', 'openHat'],
]

export const padIndex = (id: PadId): number =>
  PADS.findIndex((pad) => pad.id === id)

const byKey = new Map(PADS.map((pad, index) => [pad.key, index]))

/**
The track index a key plays, if any.
*/
export const trackForKey = (key: string): number | undefined =>
  byKey.get(key.toLowerCase())
