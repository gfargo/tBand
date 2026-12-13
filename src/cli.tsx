#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { render } from 'ink'
import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  DEFAULT_UNDO_STEPS,
  MAX_UNDO_STEPS,
  undoBudgetProblem,
} from '@gfargo/tsoundkit/undo'
import meow from 'meow'
import React from 'react'
import { decodeWav, encodeWav } from '@gfargo/tsoundkit/wav'
import { Autosaver } from './band/autosave.js'
import { Band } from './band/band.js'
import { BandSync, joinOthers } from './band/sync.js'
import { openOutput, outputNameProblem, SAMPLE_RATE } from './audio/output.js'
import { analyse } from './convert/analyse.js'
import { Converter } from './convert/converter.js'
import { findRecorder } from './convert/recorder.js'
import {
  hitsToEvents,
  leftOut,
  notesToEvents,
  plural,
} from './convert/to-song.js'
import { PADS } from './drums/pads.js'
import { TRACK_KINDS, type TrackKind } from './engine/patch.js'
import {
  noteName,
  parseKey,
  SCALE_MODES,
  type ScaleMode,
} from './music/theory.js'
import { loadDrumFolder } from './sounds/drums.js'
import { LIBRARY } from './sounds/library.js'
import { soundsFor } from './sounds/user-kits.js'
import { bounceSong, songToMidi } from './song/export.js'
import {
  BAR_TICKS,
  hasNotes,
  jamName,
  loadSong,
  MAX_TEMPO,
  MIN_TEMPO,
  newSong,
  newTrack,
  quantizeTicks,
  saveSong,
  songFile,
  songsDirectory,
  type Song,
} from './song/song.js'
import App from './ui/app.js'
import { VIEWS } from './ui/controls.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- The help shows the {rate} and {channels} placeholders that --stream takes. */
const cli = meow(
  `
  Usage
    $ tband                           Play
    $ tband export <file.wav|.mid>    Write a saved song (--song) to a file
    $ tband convert <file.wav>        Show the notes or hits in a recording,
                                      and with --out, write them as MIDI
    $ tband kits                      List the sounds for every track

  Options
    --song, -s       A song to open: a name or a .json file. A new name
                     starts a new song, saved under that name
    --tempo, -t      Tempo in BPM (40-240)
    --key, -k        Key, such as "C minor", "F#", "Bb major"
    --scale          pentatonic, diatonic or chromatic
    --view           Screen to start on: play, sound, song or convert
    --samples        A folder of your own drum WAVs (kick.wav, snare.wav, ...),
                     added as a drum kit
    --convert        A WAV file to offer on the Convert screen (repeatable)
    --mic            Command that records the microphone as raw 16-bit mono
                     44.1 kHz audio to stdout (default: parec, rec or arecord)
    --output         Sound output: pacat, aplay, sox, ffplay, ... or none
    --stream         Custom command that plays raw audio from stdin,
                     e.g. "pacat --raw --rate={rate} --channels={channels}"
    --latency        How late the sound output plays, in seconds
    --mic-latency    How late the microphone's audio arrives, in seconds
                     (default 0.03), to line up what you record
    --track          With convert: drums, bass, chords or lead (default lead)
    --out            With convert: write the result to a .mid file
    --passes         With export: how many times to play the loop
    --undo           Recorded notes Backspace can take back, 0-${MAX_UNDO_STEPS}
                     (default ${DEFAULT_UNDO_STEPS}; 0 takes back whole layers)
    --sync           Play in time with tPiano, tDrums or tBand running with
                     --sync in another terminal

  Keys
    Play the selected track on Z-M, A-J and Q-U. Enter records, Space plays,
    Tab changes track, ? shows every key, Ctrl+Z suspends to the shell. Once
    you record something, your song saves as you go and when you quit.

  Colors
    Set NO_COLOR to draw without colors. The playhead, lit keys and the
    chosen item then show in reverse video instead.

  Sound
    tBand makes its own audio and streams it to a player on your PATH:
    pacat or aplay on Linux, SoX (play) or ffmpeg anywhere.
`,
  {
    importMeta: import.meta,
    flags: {
      song: { type: 'string', shortFlag: 's' },
      tempo: { type: 'number', shortFlag: 't' },
      key: { type: 'string', shortFlag: 'k' },
      scale: { type: 'string' },
      view: { type: 'string' },
      samples: { type: 'string' },
      convert: { type: 'string', isMultiple: true },
      mic: { type: 'string' },
      output: { type: 'string' },
      stream: { type: 'string' },
      latency: { type: 'number' },
      micLatency: { type: 'number' },
      track: { type: 'string', default: 'lead' },
      out: { type: 'string' },
      passes: { type: 'number' },
      undo: { type: 'number', default: DEFAULT_UNDO_STEPS },
      sync: { type: 'boolean', default: false },
    },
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

  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isSafeInteger(value))
  ) {
    fail(
      `--${name} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`
    )
  }

  return value
}

const tempoFlag = numberFlag('tempo', cli.flags.tempo, {
  min: MIN_TEMPO,
  max: MAX_TEMPO,
})
const latencyFlag = numberFlag('latency', cli.flags.latency, {
  min: 0,
  max: 2,
})
const micLatencyFlag = numberFlag('mic-latency', cli.flags.micLatency, {
  min: 0,
  max: 2,
})
const undoProblem = undoBudgetProblem(cli.flags.undo)
if (undoProblem !== undefined) {
  fail(undoProblem)
}

const passesFlag = numberFlag('passes', cli.flags.passes, {
  min: 1,
  max: 64,
  integer: true,
})

if (
  cli.flags.view !== undefined &&
  !VIEWS.includes(cli.flags.view as (typeof VIEWS)[number])
) {
  fail(`--view must be one of: ${VIEWS.join(', ')}`)
}

const outputProblem =
  outputNameProblem(cli.flags.output) ??
  commandProblem('--stream', cli.flags.stream)
if (outputProblem !== undefined) {
  fail(outputProblem)
}

/**
Open --song: a name in the songs folder or a .json file. One that doesn't exist
yet starts a new song that saves there, except for export, which needs a song.
*/
const openSong = (name: string): { song: Song; file: string } => {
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
    }
  }

  try {
    return { song: loadSong(file), file }
  } catch (error) {
    return fail(`Couldn't open the song ${name}: ${(error as Error).message}`)
  }
}

const opened =
  cli.flags.song === undefined || cli.flags.song === ''
    ? undefined
    : openSong(cli.flags.song)
const song: Song = opened?.song ?? { ...newSong(), name: jamName() }
if (tempoFlag !== undefined) {
  song.tempo = Math.round(tempoFlag)
}

if (cli.flags.key !== undefined) {
  const key = parseKey(cli.flags.key)
  if (!key) {
    fail(`Unknown key "${cli.flags.key}". Try "C minor", "F#" or "Bb major".`)
  }

  song.key = key!
}

if (cli.flags.scale !== undefined) {
  if (!SCALE_MODES.includes(cli.flags.scale as ScaleMode)) {
    fail(
      `Unknown scale "${cli.flags.scale}". Scales: ${SCALE_MODES.join(', ')}`
    )
  }

  song.scale = cli.flags.scale as ScaleMode
}

const notices: string[] = []
if (cli.flags.samples !== undefined) {
  const directory = path.resolve(cli.flags.samples)
  const loaded = loadDrumFolder(directory, path.basename(directory))
  notices.push(...loaded.problems)
  if (loaded.found.length === 0) {
    notices.push(`No drum WAVs found in ${cli.flags.samples}`)
  } else {
    const drums = song.tracks.find((track) => track.sound.kind === 'drums')
    if (drums) {
      drums.sound = {
        ...drums.sound,
        name: loaded.name,
        drumKit: loaded.name,
        description: `Your samples from ${directory}`,
        pads: {},
      }
    }
  }
}

const [command, ...rest] = cli.input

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

    if (song.loopTicks === 0 || !hasNotes(song)) {
      fail(`${song.name} has nothing recorded yet.`)
    }

    const file = path.resolve(
      rest[0] ?? `${song.name.toLowerCase().replaceAll(/[^\da-z]+/gv, '-')}.wav`
    )
    const midi = file.toLowerCase().endsWith('.mid')
    const passes = passesFlag ?? (midi ? 1 : 2)
    try {
      fs.writeFileSync(
        file,
        midi
          ? songToMidi(song, passes)
          : encodeWav(bounceSong(song, SAMPLE_RATE, passes), SAMPLE_RATE, 2)
      )
    } catch (error) {
      fail(`Couldn't write ${file}: ${(error as Error).message}`)
    }

    console.log(`Wrote ${song.name} to ${file}`)
    process.exit(0)
    break
  }

  case 'convert': {
    const input =
      rest[0] ?? fail('Name a WAV file: tband convert take.wav --track bass')
    const kind = cli.flags.track as TrackKind
    if (!TRACK_KINDS.includes(kind)) {
      fail(
        `Unknown track "${cli.flags.track}". Tracks: ${TRACK_KINDS.join(', ')}`
      )
    }

    let decoded
    try {
      decoded = decodeWav(fs.readFileSync(path.resolve(input)))
    } catch (error) {
      fail(`Couldn't read ${input}: ${(error as Error).message}`)
    }

    const audio = decoded
    const analysis = analyse(
      audio.data,
      audio.sampleRate,
      kind === 'drums' ? 'hits' : 'notes'
    )
    const placement = {
      startTick: 0,
      tempo: song.tempo,
      loopTicks: 0,
      grid: quantizeTicks(song.quantize),
    }
    const converted =
      kind === 'drums'
        ? hitsToEvents(analysis.hits, placement)
        : notesToEvents(
            analysis.notes,
            kind,
            { key: song.key, scale: song.scale, octave: 0, snap: 'scale' },
            placement
          )
    const beat = (tick: number) => {
      const beats = tick / 96
      return `${Math.floor(beats / 4) + 1}.${(Math.floor(beats) % 4) + 1}.${Math.round((beats % 1) * 4) + 1}`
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

const initialView = VIEWS.find((view) => view === cli.flags.view) ?? 'play'
const band = new Band(SAMPLE_RATE, song, { undoNotes: cli.flags.undo })
band.file = opened?.file
const autosaver = new Autosaver(band)
const { output, problems } = await openOutput(band.engine, {
  prefer: cli.flags.output,
  streamCommand: cli.flags.stream,
  latency: latencyFlag,
})
band.output = output
if (problems.length > 0 && output.kind !== 'stream') {
  notices.push(`No sound: ${problems.join('; ')}`)
}

// Sound that stopped for good stays said; news about the player clears.
output.onProblem = (message) => {
  band.say(message, { stay: true })
}

output.onNotice = (message) => {
  band.say(message)
}

let sync: BandSync | undefined
if (cli.flags.sync) {
  try {
    sync = new BandSync(band, await joinOthers(song.tempo))
  } catch {
    notices.push("Couldn't sync with the other apps, so tBand plays on its own")
  }
}

if (notices.length > 0) {
  band.say(notices.join(' · '), { stay: true })
}

const converter = new Converter(band, {
  recorder: findRecorder(cli.flags.mic),
  files: cli.flags.convert,
  inputLatency: micLatencyFlag,
})

// Ink asks the terminal about key-release support as soon as it starts,
// before its input hook switches the terminal to raw mode. Switching early
// keeps the terminal's answer from being echoed onto the screen.
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
}

const app = render(
  <App
    band={band}
    converter={converter}
    initialView={initialView}
    sync={sync}
  />,
  {
    alternateScreen: true,
    kittyKeyboard: {
      mode: 'auto',
      // Letters only report releases when every key is sent as an escape code.
      flags: [
        'disambiguateEscapeCodes',
        'reportEventTypes',
        'reportAllKeysAsEscapeCodes',
      ],
    },
  }
)

/**
Stop the band and save the song. Runs once, whether the app quit or the
terminal was closed.
*/
let finished = false
const saveAndStop = () => {
  if (finished) {
    return
  }

  finished = true
  autosaver.stop()
  band.looper.stop()
  sync?.close()
  output.close()
  let saved: string | undefined
  if (hasNotes(band.song)) {
    try {
      saved = band.songPath()
      saveSong(band.song, saved)
    } catch (error) {
      console.error(`Couldn't save the song: ${(error as Error).message}`)
      saved = undefined
    }
  }

  if (saved === undefined) {
    return
  }

  const again =
    saved === songFile(band.song.name)
      ? band.song.name
      : path.relative(process.cwd(), saved)
  console.log(
    `Saved "${band.song.name}" to ${saved}. Open it again with: tband --song "${again}"`
  )
}

// Closing the terminal window or a kill sends a signal: save first. Ink puts
// the terminal back on the same signal.
for (const [signal, code] of [
  ['SIGHUP', 129],
  ['SIGTERM', 143],
] as const) {
  process.once(signal, () => {
    app.unmount()
    void converter.dispose()
    saveAndStop()
    process.exit(code)
  })
}

await app.waitUntilExit()
await converter.dispose()
saveAndStop()
process.exit(0)
