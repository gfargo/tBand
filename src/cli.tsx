#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { claimCopy, copyNumber } from '@gfargo/tsoundkit/copies'
import { playKey } from '@gfargo/tsoundkit/scales'
import { parseQuantize } from '@gfargo/tsoundkit/quantize'
import {
  latencyProblem,
  MAX_LATENCY,
  mergeOptions,
  rangeCheck,
} from '@gfargo/tsoundkit/settings'
import {
  actionKeyLabel,
  applyKeysSetting,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import {
  exportTarget,
  writeExportFile,
  type ExportTarget,
} from '@gfargo/tsoundkit/export-file'
import { DEFAULT_UNDO_STEPS, MAX_UNDO_STEPS } from '@gfargo/tsoundkit/undo'
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import meow from 'meow'
import { decodeWav, encodeWav } from '@gfargo/tsoundkit/wav'
import { runUntilExit } from '@gfargo/tsoundkit/terminal'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import { boundKeysHelp, soundHelpText } from '@gfargo/tsoundkit/help-text'
import { applyTheme } from '@gfargo/tsoundkit/theme'
import { remindOfUpdate } from '@gfargo/tsoundkit/updates'
import { Autosaver } from './band/autosave.js'
import { Band } from './band/band.js'
import { joinBand, type BandSync, SYNC_APP } from './band/sync.js'
import { openOutput, SAMPLE_RATE } from './audio/output.js'
import { analyse } from './convert/analyse.js'
import { Converter, isMidiFile } from './convert/converter.js'
import { convertJobs } from './convert/jobs.js'
import {
  defaultPart,
  MAX_IMPORTED_BARS,
  midiParts,
  midiToEvents,
  partsFor,
} from './convert/from-midi.js'
import { readMidi } from './convert/midi-file.js'
import { findRecorder } from './convert/recorder.js'
import {
  fitRecording,
  hitsToEvents,
  leftOut,
  notesToEvents,
  MAX_CONVERTED_BARS,
  plural,
  type Converted,
} from './convert/to-song.js'
import {
  currentLayout,
  LAYOUTS,
  setLayout,
  type Layout,
} from './band/layout.js'
import { appKeysFor, BAND_KEYS } from './ui/keys.js'
import { PADS } from './drums/pads.js'
import { FLAGS, LAUNCH } from './flags.js'
import { Engine } from './engine/engine.js'
import { cloneSound, TRACK_KINDS, type TrackKind } from './engine/patch.js'
import {
  keyOfScale,
  noteName,
  parseKey,
  type ScaleMode,
} from './music/theory.js'
import {
  DEFAULT_FRAME_RATE,
  flagName,
  keepSettings,
  keptBroken,
  readSettings,
  settingProblem,
  settingsFile,
  startingSounds,
  type SettingName,
  type Settings,
} from './settings.js'
import { drumSounds, loadDrumFolder } from './sounds/drums.js'
import { LIBRARY } from './sounds/library.js'
import { loadSongSets } from './sounds/sets.js'
import {
  addSampleKit,
  loadSongSampleKits,
  soundsFor,
} from './sounds/user-kits.js'
import { bounceSong, songToMidi } from './song/export.js'
import {
  BAR_TICKS,
  enterScene,
  fileSlug,
  clampSwing,
  hasNotes,
  MAX_SCENES,
  MAX_SWING,
  MIN_SWING,
  sceneAt,
  sceneHasNotes,
  jamName,
  loadSong,
  moveSongToKey,
  newSong,
  newTrack,
  quantizeTicks,
  saveSong,
  songFile,
  songsDirectory,
  type Song,
} from './song/song.js'
import type { RollSetting } from './ui/roll-layout.js'
import { VIEWS } from './ui/views.js'
import { THEME_SETTINGS } from './ui/theme.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- The help shows the {rate} and {channels} placeholders that --stream takes. */
/**
A shared action's keys, as the keys setting left them, for the help: the
first, or with \`separator\` all of them.
*/
const keysOf = (action: SharedAction, separator?: string): string =>
  actionKeyLabel(BAND_KEYS, action, {
    first: separator === undefined,
    separator,
  })

/**
The --help text. Built only for --help, once the keys setting is applied,
so it lists the keys as the user bound them.
*/
const helpText = (): string =>
  `
  Usage
    $ tband                           Play
    $ tband export [file.wav|.mid]    Write a saved song (--song) to a file;
                                      with no file named, a .wav in your
                                      exportFolder setting
    $ tband convert <file.wav|.mid>   Show the notes or hits in a recording
                                      or a MIDI file, and with --out, write
                                      them as MIDI
    $ tband kits                      List the sounds and slice sets for
                                      every track

  Options
    --song, -s       A song to open: a name or a .json file. A new name
                     starts a new song, saved under that name
    --tempo, -t      Tempo in BPM (40-240)
    --key, -k        Key, such as "C minor", "F#", "Bb major". A saved
                     song's notes move to the new key. A scale such as
                     "D celtic", an instrument such as "C harmonica" or its
                     notes, as in "D E F G A C", also keeps every note
                     played in it
    --scale          pentatonic, diatonic or chromatic
    --quantize       Grid recorded notes snap to: off, 1/4, 1/8, 1/16 or
                     1/32 (default 1/16)
    --swing          How far the off-beat sixteenths swing, ${MIN_SWING}-${MAX_SWING}
                     (${MIN_SWING} plays straight, 66 is a shuffle)
    --view           Screen to start on: play, sound, song, convert, layers
                     or scenes
    --samples        A folder of your own drum WAVs (kick.wav, snare.wav, ...),
                     added as a drum kit the song remembers
    --convert        A WAV or MIDI file to offer on the Convert screen
                     (repeatable)
    --mic            Command that records the microphone as raw 16-bit mono
                     44.1 kHz audio to stdout (default: parec, rec or arecord)
    --output         Sound output: pacat, aplay, sox, ffplay, ... or none
    --stream         Custom command that plays raw audio from stdin,
                     e.g. "pacat --raw --rate={rate} --channels={channels}"
    --latency        How late the sound output plays, in seconds (0-${MAX_LATENCY})
    --mic-latency    How late the microphone's audio arrives, in seconds
                     (default 0.03), to line up what you record
    --track          With convert: drums, bass, chords or lead (default lead)
    --out            With convert: write the result to a .mid file
    --bars           With convert: the longest loop it sets, 1-${MAX_IMPORTED_BARS} bars
                     (default ${MAX_CONVERTED_BARS} for a WAV, a MIDI file's own length)
    --passes         With export: how many times to play the loop
    --scene          With export: which scene to write, from 1 (default:
                     the one that was playing when the song was saved)
    --undo           Recorded notes Backspace can take back, 0-${MAX_UNDO_STEPS}
                     (default ${DEFAULT_UNDO_STEPS}; 0 takes back whole layers)
    --sync           Play in time with tPiano, tDrums, tBand, tBass or
                     tSynth running with --sync in another terminal
    --midi           Which MIDI keyboards and pads play the selected track:
                     auto (default: every one plugged in, now or later),
                     off, or part of a device's name, such as keystep. Add
                     a colon and parts to use only those: auto:keys,
                     auto:pads or launchkey:keys+pads. In a jam (--sync) it
                     plays only while it's the app picked with the device or
                     track buttons, as auto:active+active-knobs does; auto:all
                     plays it always
    --no-fx          Don't send to tFx (sends only while tFx is running)
    --calibrate      Measure how late the sound output plays before you
                     start: tap Space along to four bars of clicks, then
                     Enter saves it as your latency setting (Esc skips)

  Settings
    Options you use every time can go in ${settingsFile()}
    as JSON: output, stream, latency, micLatency, mic, undo, volume,
    clickVolume, exportFolder (where ${keysOf('exportMidi')} and tband export with no file
    named save), convertBars (as --bars), frameRate (how
    many times a second the screen redraws, 5-60, default 25; lower it for
    a slow terminal), roll (below, beside or off: where the piano roll
    goes; ~ changes it and it's kept), layout (${LAYOUTS.join(', ')}), theme (${THEME_SETTINGS.join(', ')}; auto reads the terminal's background),
    playerBuffer (1-4: more sound buffered for a player that crackles),
    midi (as --midi), keys (move a shared key, such as {"record":
    "Ctrl+R"}; the readme lists them, and this help follows them), and the
    tempo, key, scale, quantize, swing and drumsKit, bassKit, chordsKit and
    leadKit a new song starts with. Flags win over the file. The grid you
    pick with ${keysOf('quantize')} is kept there for the next new song.

  Keys
    Play the selected track on Z-M, A-J and Q-U, or the keys in the same
    places with the layout setting (qwertz, azerty or dvorak; ${keysOf('help')} shows
    them). ${keysOf('record')} records, ${keysOf('playStop')} plays, 1-4 pick a track, Tab changes
    screen (Play, Sound, Song, Convert, Layers, Scenes; Shift+Tab goes
    back), ${keysOf('exportMidi')} exports the scene as MIDI and WAV, ${keysOf('sampleSets')} picks a sample set,
    & (Shift+7) edits the track's notes on the piano roll: pick, move,
    transpose, copy and remove them, and Esc is done.
    ~ puts the track's piano roll below or beside the keys, ${keysOf('help', ' or ')} shows
    every key, Ctrl+Z suspends to the shell. Once you record
    something, your song saves as you go and when you quit.
    A MIDI keyboard plays the selected track too, as hard as you strike it:
    each key its own note, outside the scale as well, with its own sustain
    pedal, or on drums the pad for its General MIDI drum note. Drum pads
    play the drums whichever track is selected.

  Colors
    tBand reads the terminal's background and picks dark or light colours;
    set "theme": "light" or "dark" in the settings file to choose. Set
    NO_COLOR to draw without colors. The playhead, lit keys and the chosen
    item then show in reverse video instead.

${soundHelpText('tBand')}
`

// The help checks the keys setting against tBand's own keys on a US
// keyboard, as its Keys paragraph names them.
const helpKeys = {
  file: settingsFile(),
  own: appKeysFor(currentLayout()),
  app: 'tBand',
}

const cli = readFlags(
  (_argv, help = '') =>
    meow(help, {
      importMeta: import.meta,
      flags: FLAGS,
    }),
  {
    ...LAUNCH,
    help: boundKeysHelp(BAND_KEYS, helpKeys, helpText),
  }
)
/* eslint-enable unicorn/no-incorrect-template-string-interpolation */

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

/**
A number flag, checked: meow turns "abc" into NaN, which would otherwise
silence the band or write an empty file.
*/
const numberFlag = (
  name: string,
  value: number | undefined,
  { min, max, integer = false }: { min: number; max: number; integer?: boolean }
): number | undefined => {
  if (value === undefined) {
    return undefined
  }

  const reason = rangeCheck(min, max, { wholeNumber: integer })(value)
  if (reason !== undefined) {
    fail(`--${name} ${reason}`)
  }

  return value
}

// Flags typed now, checked: a flag that can't be used stops tBand.
const flags: Settings = {
  output: cli.flags.output,
  stream: cli.flags.stream,
  latency: cli.flags.latency,
  micLatency: cli.flags.micLatency,
  mic: cli.flags.mic,
  tempo: cli.flags.tempo,
  key: cli.flags.key,
  scale: cli.flags.scale,
  quantize: cli.flags.quantize,
  swing: cli.flags.swing,
  undo: cli.flags.undo,
  midi: cli.flags.midi,
  convertBars: cli.flags.bars,
}
for (const [name, value] of Object.entries(flags)) {
  if (value === undefined) {
    continue
  }

  const flag = flagName(name)
  if (name === 'latency' || name === 'micLatency') {
    // Every tSoundKit app takes the same latencies.
    const problem = latencyProblem(value as number, flag)
    if (problem !== undefined) {
      fail(problem)
    }

    continue
  }

  const problem = settingProblem(name as SettingName, value as never)
  if (problem !== undefined) {
    fail(`--${flag} ${problem}`)
  }
}

const passesFlag = numberFlag('passes', cli.flags.passes, {
  min: 1,
  max: 64,
  integer: true,
})
const sceneFlag = numberFlag('scene', cli.flags.scene, {
  min: 1,
  max: MAX_SCENES,
  integer: true,
})

if (
  cli.flags.view !== undefined &&
  !VIEWS.includes(cli.flags.view as (typeof VIEWS)[number])
) {
  fail(`--view must be one of: ${VIEWS.join(', ')}`)
}

// The settings file, then the flags: a setting that can't be used is
// skipped with a notice, and a flag wins over the file. A player picked
// with a flag replaces the file's player, whichever way the file names it.
const notices: string[] = []
const settings = readSettings()
notices.push(...settings.problems)
const fromFile = { ...settings.values }
if (flags.output !== undefined || flags.stream !== undefined) {
  delete fromFile.output
  delete fromFile.stream
}

const options = mergeOptions<Settings>(
  { undo: DEFAULT_UNDO_STEPS },
  fromFile,
  flags
)

// The keys and colours to play with, from the settings file.
if (options.layout !== undefined) {
  setLayout(options.layout as Layout)
}

// The user's keys for the shared actions. The layout is applied first, so
// the keys that moved with it are the ones a binding is checked against.
const keyProblems = applyKeysSetting(BAND_KEYS, options.keys, {
  own: appKeysFor(currentLayout()),
  app: 'tBand',
  source: settingsFile(),
})
notices.push(...keyProblems)

/**
Open --song: a name in the songs folder or a .json file. One that doesn't exist
yet starts a new song that saves there, except for export, which needs a song.
*/
const openSong = (
  name: string
): { song: Song; file: string; fresh: boolean } => {
  const json = name.toLowerCase().endsWith('.json')
  const file = json ? path.resolve(name) : songFile(name)
  if (!fs.existsSync(file)) {
    if (cli.input[0] === 'export') {
      return fail(`There's no saved song called ${name} (looked for ${file})`)
    }

    return {
      song: {
        ...newSong(),
        name: json ? path.basename(name).slice(0, -5) : name,
      },
      file,
      fresh: true,
    }
  }

  try {
    return {
      song: loadSong(file, { quantize: parseQuantize(options.quantize) }),
      file,
      fresh: false,
    }
  } catch (error) {
    return fail(`Couldn't open the song ${name}: ${(error as Error).message}`)
  }
}

// A second tBand goes by a name of its own, and starts a jam of its own.
if (cli.input.length === 0) {
  await claimCopy(SYNC_APP)
}

const opened =
  cli.flags.song === undefined || cli.flags.song === ''
    ? undefined
    : openSong(cli.flags.song)
const song: Song = opened?.song ?? {
  ...newSong(),
  name: jamName(new Date(), copyNumber(SYNC_APP)),
}
// A new song starts with the kits in the settings file, before the kits and
// sets the song plays are loaded.
if (opened?.fresh !== false) {
  for (const [index, sound] of startingSounds(options).entries()) {
    const track = song.tracks[index]
    if (track !== undefined && sound !== undefined) {
      track.sound = cloneSound(sound)
    }
  }
}

// A kit made with --samples is found again in the folder it came from.
for (const folder of loadSongSampleKits(
  song.tracks.map((track) => track.sound)
)) {
  notices.push(`Can't find this song's drum samples in ${folder}`)
}

// Slice sets are read from tSoundKit's shared folder; a track whose set is
// gone keeps it in the song and plays its synth until the set is back.
const slicesNotices = loadSongSets(song.tracks, SAMPLE_RATE).map(
  (notice) => `${notice[0]!.toUpperCase()}${notice.slice(1)}`
)
notices.push(...slicesNotices)

// A new song starts at the tempo, key and scale in the settings file; a
// saved song keeps its own unless a flag says otherwise.
const start = opened?.fresh === false ? flags : options
if (start.tempo !== undefined) {
  song.tempo = Math.round(start.tempo)
}

// On a saved song, --key moves the notes too, as changing key in the app does.
if (start.key !== undefined) {
  const key = parseKey(start.key)
  if (key !== undefined) {
    moveSongToKey(song, key)
  }

  // More than a key: every note is kept to it, as in a jam that is in one. A
  // key typed changes the jam's; the settings file's doesn't.
  if (
    playKey.scale === undefined ? key === undefined : flags.key !== undefined
  ) {
    playKey.set(start.key)
  }
}

if (playKey.scale !== undefined) {
  moveSongToKey(song, keyOfScale(playKey.scale))
}

if (start.scale !== undefined) {
  song.scale = start.scale as ScaleMode
}

if (start.swing !== undefined) {
  song.swing = clampSwing(start.swing)
}

const startQuantize = parseQuantize(start.quantize)
if (startQuantize !== undefined) {
  song.quantize = startQuantize
}

if (cli.flags.samples !== undefined) {
  const directory = path.resolve(cli.flags.samples)
  const loaded = loadDrumFolder(directory, path.basename(directory))
  notices.push(...loaded.problems)
  if (loaded.found.length === 0) {
    notices.push(`No drum WAVs found in ${cli.flags.samples}`)
  } else {
    const drums = song.tracks.find((track) => track.sound.kind === 'drums')
    if (drums) {
      // The folder saves with the song, and the kit joins the kit list.
      drums.sound = {
        ...drums.sound,
        name: loaded.name,
        drumKit: loaded.name,
        samples: directory,
        description: `Your samples from ${directory}`,
        pads: {},
      }
      addSampleKit(cloneSound(drums.sound))
    }
  }
}

const [command, ...rest] = cli.input
// The commands print and quit, so a problem with the settings goes to the
// terminal; the app shows it on screen.
if (command !== undefined) {
  for (const problem of settings.problems) {
    console.error(problem)
  }
}

switch (command) {
  case 'kits': {
    for (const kind of TRACK_KINDS) {
      console.log(`${kind}:`)
      for (const sound of soundsFor(kind)) {
        console.log(
          `  ${sound.name.padEnd(18)} ${sound.description}${sound.user ? ' (yours)' : ''}`
        )
      }
    }

    process.exit(0)
    break
  }

  case 'export': {
    if (cli.flags.song === undefined || cli.flags.song === '') {
      fail(
        'Pick a saved song with --song (they live in ' + songsDirectory() + ')'
      )
    }

    // With no file named, the song's own name and .wav.
    const extension =
      rest[0] === undefined ? '.wav' : path.extname(rest[0]).toLowerCase()
    if (extension !== '.wav' && extension !== '.mid') {
      fail(
        `Export writes a .wav or .mid file${extension === '' ? '; add one to the name' : `, not ${extension}`}`
      )
    }

    if (sceneFlag !== undefined) {
      if (sceneFlag > song.scenes.length) {
        fail(
          `${song.name} has ${song.scenes.length === 1 ? 'one scene' : `${song.scenes.length} scenes`}; there's no scene ${sceneFlag}.`
        )
      }

      enterScene(song, sceneFlag - 1)
    }

    if (!hasNotes(song)) {
      fail(`${song.name} has nothing recorded yet.`)
    }

    if (song.loopTicks === 0 || !sceneHasNotes(sceneAt(song, song.scene)!)) {
      fail(
        `Scene ${song.scene + 1} of ${song.name} has nothing recorded yet; pick another with --scene.`
      )
    }

    for (const notice of slicesNotices) {
      console.error(notice)
    }

    // A file named on the command line is written over, as asked. One named
    // after the song keeps a file already there: the new one gets a number
    // on the end instead, as an export from the app does.
    const target = exportTarget({
      named: rest[0],
      // A file named here is written over, as asked.
      force: true,
      folder: options.exportFolder,
      name: fileSlug(song.name, 'untitled'),
      stamp: false,
    })
    const { file } = target as ExportTarget
    const midi = extension === '.mid'
    const passes = passesFlag ?? (midi ? 1 : 2)
    try {
      const bytes = midi
        ? songToMidi(song, passes)
        : encodeWav(bounceSong(song, SAMPLE_RATE, passes), SAMPLE_RATE, 2)
      // With no file named, as the export from the app does: the
      // exportFolder setting, made if it isn't there yet, else the folder
      // you're in.
      writeExportFile(target as ExportTarget, bytes)
    } catch (error) {
      fail(`Couldn't write ${file}: ${(error as Error).message}`)
    }

    console.log(`Wrote ${song.name} to ${file}`)
    process.exit(0)
    break
  }

  case 'convert': {
    const input =
      rest[0] ??
      fail('Name a WAV or MIDI file: tband convert take.wav --track bass')
    const kind = cli.flags.track as TrackKind
    if (!TRACK_KINDS.includes(kind)) {
      fail(`--track must be one of: ${TRACK_KINDS.join(', ')}`)
    }

    const placement = {
      startTick: 0,
      tempo: song.tempo,
      loopTicks: 0,
      grid: quantizeTicks(song.quantize),
      ...(options.convertBars !== undefined && {
        maxBars: options.convertBars,
      }),
    }
    let converted: Converted
    if (isMidiFile(input)) {
      let file
      try {
        file = readMidi(fs.readFileSync(path.resolve(input)))
      } catch (error) {
        fail(`Couldn't read ${input}: ${(error as Error).message}`)
      }

      const parts = partsFor(midiParts(file), kind)
      if (parts.length === 0) {
        fail(
          kind === 'drums'
            ? `${input} has no drums (channel 10) for --track drums.`
            : `${input} only has drums (channel 10). Use --track drums.`
        )
      }

      const part = parts[defaultPart(parts, kind)]!
      if (parts.length > 1) {
        const others = parts.filter((each) => each !== part)
        console.log(
          `From ${part.name}. The file also has ${others.map((each) => each.name).join(', ')}; the Convert screen can bring in any of them.`
        )
      }

      const imported = midiToEvents(file, part.notes, kind, {
        key: song.key,
        scale: song.scale,
        snap: 'scale',
        ...placement,
      })
      converted = imported
      if (
        file.tempo !== undefined &&
        Math.abs(file.tempo - song.tempo) >= 0.5
      ) {
        console.log(
          `The file is at ${Math.round(file.tempo)} BPM; tBand plays it at ${song.tempo} (--tempo changes that).`
        )
      }

      if (imported.unknown > 0) {
        console.log(
          `Left out ${plural(imported.unknown, 'drum note')} with no pad in tBand.`
        )
      }
    } else {
      let decoded
      try {
        decoded = decodeWav(fs.readFileSync(path.resolve(input)))
      } catch (error) {
        fail(`Couldn't read ${input}: ${(error as Error).message}`)
      }

      const audio = fitRecording(decoded.data, decoded.sampleRate, placement)
      const analysis = analyse(
        audio,
        decoded.sampleRate,
        kind === 'drums' ? 'hits' : 'notes'
      )
      converted = {
        ...(kind === 'drums'
          ? hitsToEvents(analysis.hits, placement)
          : notesToEvents(
              analysis.notes,
              kind,
              { key: song.key, scale: song.scale, octave: 0, snap: 'scale' },
              placement
            )),
        cut: audio.length < decoded.data.length,
      }
    }

    const beat = (tick: number) => {
      const beats = tick / 96
      // Bar, beat and the sixteenth the tick falls in, from 1.1.1.
      return `${Math.floor(beats / 4) + 1}.${(Math.floor(beats) % 4) + 1}.${Math.floor((beats % 1) * 4) + 1}`
    }

    for (const event of converted.events) {
      const what =
        event.pad === undefined
          ? (event.notes ?? []).map((note) => noteName(note)).join(' ')
          : (PADS.find((pad) => pad.id === event.pad)?.name ?? event.pad)
      console.log(
        `${beat(event.tick).padEnd(8)} ${what.padEnd(14)} velocity ${event.velocity.toFixed(2)}`
      )
    }

    const word = kind === 'drums' ? 'hit' : 'note'
    console.log(
      `${plural(converted.events.length, word)} in ${plural(converted.loopTicks / BAR_TICKS, 'bar')} at ${song.tempo} BPM`
    )
    const dropped = leftOut(converted, word)
    if (dropped !== '') {
      console.log(dropped)
    }

    if (cli.flags.out !== undefined && cli.flags.out !== '') {
      const tracks = TRACK_KINDS.map((each) => {
        const track = newTrack(LIBRARY[each][0]!)
        if (each === kind) {
          track.layers = [{ events: converted.events }]
        }

        return track
      })
      const out: Song = { ...song, loopTicks: converted.loopTicks, tracks }
      fs.writeFileSync(path.resolve(cli.flags.out), songToMidi(out, 1))
      console.log(`Wrote ${cli.flags.out}`)
    }

    process.exit(0)
    break
  }

  case undefined: {
    break
  }

  default: {
    fail(`Unknown command "${command}". Run tband --help.`)
  }
}

// Checked after the flags, so a mistyped flag in a script is named as such
// rather than as a missing terminal.
checkTerminal(LAUNCH)

// Ink, React and the screens load only now, to play: the commands above
// print and quit without them, so they start in a fraction of the time.
const [{ renderApp }, { default: React }, { default: App, MIDI_PROBLEM }] =
  await Promise.all([
    import('@gfargo/tsoundkit/start'),
    import('react'),
    import('./ui/app.js'),
  ])

let { latency } = options
if (cli.flags.calibrate) {
  const { calibrateLatency, calibrationNotes } =
    await import('@gfargo/tsoundkit/calibrate')
  // The check plays tBand's click on an engine and an output of its own,
  // with no send to tFx.
  const engine = new Engine([], SAMPLE_RATE, drumSounds, 90)
  const outcome = await calibrateLatency({
    app: 'tBand',
    goOn: 'plays',
    file: settingsFile(),
    async open() {
      const { output, problems } = await openOutput(engine, {
        prefer: options.output,
        stream: options.stream,
      })
      return {
        clock:
          output.kind === 'stream'
            ? {
                now: () => output.sentTime(),
                click(time, accent) {
                  engine.schedule(Math.round(time * SAMPLE_RATE), {
                    type: 'click',
                    accent,
                  })
                },
                cancel() {
                  engine.cancel()
                },
              }
            : undefined,
        problems,
        close() {
          output.close()
        },
      }
    },
  })
  if (outcome.quit) {
    process.exit(0)
  }

  if (outcome.latency !== undefined) {
    latency = outcome.latency
  }

  notices.push(...calibrationNotes(outcome, 'tBand'))
}

const initialView = VIEWS.find((view) => view === cli.flags.view) ?? 'play'
// Slice sets and the Convert screen's listening run on a thread of their
// own, started now so the first , or . doesn't wait for it. runUntilExit
// stops it on the way out.
const audioWorker = createAudioWorker({ modules: [convertJobs] })
audioWorker.warm()
const band = new Band(SAMPLE_RATE, song, {
  undoNotes: options.undo,
  worker: audioWorker,
})
band.file = opened?.file
band.exportFolder = options.exportFolder
if (options.volume !== undefined) {
  band.engine.masterVolume = options.volume
}

if (options.clickVolume !== undefined) {
  band.engine.metronomeVolume = options.clickVolume
}

band.defaultQuantize = parseQuantize(options.quantize) ?? band.defaultQuantize
// The grid picked in the app is where the next new song starts.
band.onQuantize = (quantize) => {
  try {
    const backup = keepSettings({ quantize })
    if (backup !== undefined) {
      band.problem(`${keptBroken(backup)}; quantize ${quantize}`, {
        id: 'settings',
      })
    }
  } catch (error) {
    band.say(`Couldn't keep the grid: ${(error as Error).message}`)
  }
}

const autosaver = new Autosaver(band)
// While tFx is running, a copy of the whole mix goes to it. The sound that
// plays here stays untouched, and with --no-fx nothing is wrapped at all.
const { output, problems } = await openOutput(band.engine, {
  fx: cli.flags.fx && { app: 'tband' },
  prefer: options.output,
  stream: options.stream,
  latency,
  playerBuffer: options.playerBuffer,
})
band.output = output

if (problems.length > 0 && output.kind !== 'stream') {
  notices.push(`No sound: ${problems.join('; ')}`)
}

// Sound that stopped for good stays said; news about the player clears.
output.onProblem = (message) => {
  band.problem(message, { id: 'sound' })
}

output.onNotice = (message) => {
  band.say(message)
}

let sync: BandSync | undefined
if (cli.flags.sync) {
  const joined = await joinBand(band)
  if (joined.sync === undefined) {
    notices.push(joined.notice)
  } else {
    sync = joined.sync
  }
}

// Each start-up problem stays until Esc, and the help lists them.
for (const notice of notices) {
  band.problem(notice)
}

// MIDI keyboards play the selected track, those plugged in later too.
// Without MIDI on the machine tBand plays on, and says so only when a device
// was asked for by name.
const { openMidiInput } = await import('@gfargo/tsoundkit/midi-input')
const { input: midi, problem: midiProblem } = await openMidiInput({
  want: options.midi,
  only: ['keys', 'pads', 'knobs', 'faders', 'buttons'],
})
if (midiProblem !== undefined) {
  band.problem(midiProblem, { id: MIDI_PROBLEM })
}

const converter = new Converter(band, {
  worker: audioWorker,
  recorder: findRecorder(options.mic),
  files: cli.flags.convert,
  inputLatency: options.micLatency,
  maxBars: options.convertBars,
})

// The colours: the theme setting, or on auto (the default) the terminal's
// background, asked before Ink takes the terminal.
await applyTheme(options.theme)

const frameRate = options.frameRate ?? DEFAULT_FRAME_RATE
const app = renderApp(
  <App
    band={band}
    converter={converter}
    initialView={initialView}
    sync={sync}
    midi={midi}
    fx={output.fxSend}
    frameRate={frameRate}
    // With no choice kept, the roll shows below the keys when it fits.
    initialRoll={(options.roll as RollSetting | undefined) ?? 'below'}
    onRoll={(roll) => {
      try {
        keepSettings({ roll })
      } catch {
        // The roll goes back where it was next time; nothing else is lost.
      }
    }}
  />,
  // Ctrl+C is tBand's own quit key, as in the other apps: it ends the app,
  // and runUntilExit saves the song on the way out.
  { maxFps: frameRate }
)

/**
Stop the band and save the song, however tBand ends: quit, a closed
terminal window, a kill, or an error in the screens. Returns false when the
song couldn't be saved, so tBand exits with 1.
*/
const saveAndStop = (): boolean => {
  autosaver.stop()
  band.looper.stop()
  // An open device keeps the process alive.
  midi?.close()
  sync?.close()
  output.close()
  if (!hasNotes(band.song)) {
    return true
  }

  let saved: string
  try {
    saved = band.songPath()
    saveSong(band.song, saved)
  } catch (error) {
    console.error(`Couldn't save the song: ${(error as Error).message}`)
    return false
  }

  const again =
    saved === songFile(band.song.name)
      ? band.song.name
      : path.relative(process.cwd(), saved)
  console.log(
    `Saved "${band.song.name}" to ${saved}. Open it again with: tband --song "${again}"`
  )
  return true
}

// Looked up in the background, once a day, and quiet when there's nothing new.
void remindOfUpdate({
  app: 'tBand',
  from: import.meta.url,
  say(text) {
    band.say(text)
  },
})

await runUntilExit(app, async () => {
  await converter.dispose()
  return saveAndStop()
})
