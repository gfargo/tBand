/**
 The readme's screenshots, taken by tsoundkit-shots (yarn screenshots).
 Each scene: name (name.svg, or name.gif filmed frame by frame), size
 [columns, rows], args, keys ('a', 'S-a', '+a'/'-a' held with kitty, 250 ms,
 'frame:N'), and wait, start, kitty, files, sound, trim, title. See
 tSoundKit's readme for the whole list.
 */
import { Buffer } from 'node:buffer'

export const APP = 'tband'

// A song to play over: two bars of drums, bass and chords in C minor, with
// the lead track left for the keyboard. 96 ticks to the beat.
const played = (tick, length, velocity, sound) => ({
  tick,
  length,
  velocity,
  ...(typeof sound === 'string' ? { pad: sound } : { notes: sound }),
  cycle: -1,
})
const NIGHT_DRIVE = {
  app: 'tband',
  version: 1,
  name: 'Night Drive',
  tempo: 96,
  key: { root: 0, mode: 'minor' },
  scale: 'pentatonic',
  loopTicks: 768,
  quantize: '1/16',
  metronome: true,
  tracks: [
    [
      ...[0, 144, 384, 528].map((tick) => played(tick, 0, 0.9, 'kick')),
      ...[192, 576].map((tick) => played(tick, 0, 0.85, 'snare')),
      ...[0, 48, 96, 144, 192, 240, 288, 384, 432, 480, 528, 576, 624, 672].map(
        (tick) => played(tick, 0, tick % 96 ? 0.6 : 0.75, 'closedHat')
      ),
      ...[336, 720].map((tick) => played(tick, 0, 0.7, 'openHat')),
    ],
    [
      played(0, 168, 0.85, [36]),
      played(192, 72, 0.7, [36]),
      played(288, 72, 0.75, [43]),
      played(384, 168, 0.85, [39]),
      played(576, 72, 0.7, [41]),
      played(672, 72, 0.75, [43]),
    ],
    [
      played(0, 360, 0.7, [48, 51, 55, 58]),
      played(384, 180, 0.7, [51, 55, 58]),
      played(576, 180, 0.7, [53, 56, 60]),
    ],
    [],
  ].map((events) => ({ layers: events.length > 0 ? [{ events }] : [] })),
}
const SONG_FILES = { 'config/tband/songs/night-drive.json': NIGHT_DRIVE }
// A MIDI keyboard plugged in here would show in the header.
const SONG = ['--song', 'night-drive', '--midi', 'off']

// A hummed melody to convert: eight sung notes up and down C minor
// pentatonic, as a 16-bit mono WAV.
const humWav = () => {
  const rate = 22_050
  const notes = [60, 63, 65, 67, 70, 67, 65, 63]
  const noteLength = Math.round(rate * 0.3)
  const samples = notes.length * noteLength + rate / 2
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  let phase = 0
  for (let index = 0; index < samples; index++) {
    const note = notes[Math.floor(index / noteLength)]
    const within = (index % noteLength) / noteLength
    // A soft start and end to each note, and silence after the last.
    const level =
      note === undefined ? 0 : Math.min(1, within * 12, (1 - within) * 12)
    phase += (2 * Math.PI * 440 * 2 ** (((note ?? 60) - 69) / 12)) / rate
    const value = level * 0.5 * (Math.sin(phase) + 0.3 * Math.sin(2 * phase))
    wav.writeInt16LE(Math.round(value * 20_000), 44 + index * 2)
  }

  return wav
}

// Frames for a GIF while the loop plays: `count` frames, `ms` apart.
const film = (count, ms) =>
  Array.from({ length: count }, () => [`frame:${ms}`, ms]).flat()

// Lead notes for the GIF: hold each key for a frame or two.
const lead = (keys) =>
  keys.flatMap((key) => [
    `+${key}`,
    'frame:160',
    160,
    'frame:160',
    160,
    `-${key}`,
    'frame:160',
    160,
  ])

export const SCENES = [
  {
    name: 'tband-loop.gif',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: [
      'Space',
      ...film(6, 160),
      '4',
      ...film(3, 160),
      ...lead(['d', 'f', 'g', 'f', 'd', 's', 'a', 'f', 'g', 'h', 'g', 'd']),
      ...film(6, 160),
    ],
  },
  {
    name: 'tband-play-lead',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', '4', 900, '+d', '+g'],
    wait: 200,
  },
  {
    name: 'tband-play-chords',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', '3', 900, '+f'],
    wait: 200,
  },
  {
    name: 'tband-play-drums',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 1100, '+z', '+c'],
    wait: 30,
  },
  {
    // The chords track's loop on the piano roll, under the keys.
    name: 'tband-roll',
    size: [80, 30],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', '3', 'S-`', 1300],
    wait: 0,
  },
  {
    name: 'tband-sound',
    size: [80, 26],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', '2', 'o', 900],
    wait: 0,
  },
  {
    name: 'tband-song',
    size: [80, 26],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'k', 900],
    wait: 0,
  },
  {
    name: 'tband-convert',
    size: [80, 22],
    kitty: true,
    files: { ...SONG_FILES, 'hum.wav': humWav() },
    args: [...SONG, '--convert', 'hum.wav', '--view', 'convert'],
    keys: ['Space', '4', 'Right', 400, 'Enter', 1500],
    wait: 0,
  },
  {
    name: 'tband-narrow',
    size: [64, 20],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', '2', 900, '+f'],
    wait: 150,
  },
  {
    name: 'tband-help',
    size: [80, 28],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['a', 'S-/'],
    wait: 300,
  },
]
