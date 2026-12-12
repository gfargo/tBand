import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

/**
A command that plays raw audio (signed 16-bit little-endian, interleaved)
from its standard input for as long as it stays open. One of these lets
tDrums mix every sound itself, with exact timing.
*/
export type StreamPlayer = {
  name: string
  command: string
  args: (sampleRate: number, channels: number) => string[]
  /**
  Rough seconds between writing audio and hearing it.
  */
  latency: number
  /**
  Read one line of the player's progress output, if it prints any. Players
  that report how far they've got let tBand write only a little ahead of
  them, so audio can't pile up in the pipe and play late.
  */
  progress?: (line: string) => PlayerProgress | undefined
}

/**
How far a player has got: the seconds of audio it has read from its input,
how much it is holding in its own queue, or the second of audio it is
playing right now.
*/
export type PlayerProgress =
  { readSeconds: number } | { queuedBytes: number } | { playingSeconds: number }

/**
SoX's `-S` progress line, for instance
`In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k ...`: the time is how much
input it has read.
*/
export const soxProgress = (line: string): PlayerProgress | undefined => {
  const match =
    /In:\S*\s+(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+(?:\.\d+)?)/v.exec(
      line
    )
  if (!match?.groups) {
    return undefined
  }

  const { hours = '0', minutes = '0', seconds = '0' } = match.groups
  return {
    readSeconds: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds),
  }
}

/**
The `-stats` line of ffplay, for instance
`   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0`. The
first number is the second of audio it is playing. Its queue of decoded
audio isn't in `aq`, so that clock is the only true measure of how far
behind it is. Until playback starts the clock reads `nan`, and `aq` (audio
read but not yet decoded) is all there is to go on.
*/
export const ffplayProgress = (line: string): PlayerProgress | undefined => {
  const { clock } = /^\s*(?<clock>-?\d+\.\d+)\s/v.exec(line)?.groups ?? {}
  if (clock !== undefined) {
    return { playingSeconds: Number(clock) }
  }

  const { kilobytes } = /\baq=\s*(?<kilobytes>\d+)KB/v.exec(line)?.groups ?? {}
  return kilobytes === undefined
    ? undefined
    : { queuedBytes: Number(kilobytes) * 1024 }
}

/**
A command that plays one sound file and exits. The fallback when no stream
player is installed: each hit starts its own process, so timing is looser.
*/
export type FilePlayer = {
  name: string
  command: string
  args: (file: string) => string[]
}

export const streamPlayers = (
  platform: NodeJS.Platform = process.platform
): StreamPlayer[] => {
  const sox: StreamPlayer = {
    name: 'sox',
    command: 'play',
    args: (rate, channels) => [
      // A small read buffer: SoX's default holds tens of milliseconds of
      // audio before it reaches the speakers.
      '--buffer',
      '512',
      // Report progress (and only failures besides), so the clock can follow
      // how far the player has really got.
      '-V1',
      '-S',
      '-t',
      'raw',
      '-r',
      String(rate),
      '-e',
      'signed-integer',
      '-b',
      '16',
      '--endian',
      'little',
      '-c',
      String(channels),
      '-',
    ],
    latency: 0.05,
    progress: soxProgress,
  }
  const ffplay: StreamPlayer = {
    name: 'ffplay',
    command: 'ffplay',
    args: (rate, channels) => [
      '-nodisp',
      '-autoexit',
      '-loglevel',
      'error',
      '-stats',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-probesize',
      '32',
      '-analyzeduration',
      '0',
      '-f',
      's16le',
      '-sample_rate',
      String(rate),
      '-ch_layout',
      channels === 1 ? 'mono' : 'stereo',
      '-i',
      '-',
    ],
    latency: 0.1,
    progress: ffplayProgress,
  }

  if (
    platform === 'linux' ||
    platform === 'freebsd' ||
    platform === 'openbsd'
  ) {
    return [
      {
        name: 'pacat',
        command: 'pacat',
        args: (rate, channels) => [
          '--playback',
          '--raw',
          '--format=s16le',
          `--rate=${rate}`,
          `--channels=${channels}`,
          '--latency-msec=30',
          '--client-name=tDrums',
        ],
        latency: 0.03,
      },
      {
        name: 'aplay',
        command: 'aplay',
        args: (rate, channels) => [
          '-q',
          '-t',
          'raw',
          '-f',
          'S16_LE',
          '-r',
          String(rate),
          '-c',
          String(channels),
          '--buffer-time=50000',
          '-',
        ],
        latency: 0.05,
      },
      sox,
      ffplay,
    ]
  }

  return [sox, ffplay]
}

export const filePlayers = (
  platform: NodeJS.Platform = process.platform
): FilePlayer[] => {
  if (platform === 'darwin') {
    return [{ name: 'afplay', command: 'afplay', args: (file) => [file] }]
  }

  if (platform === 'win32') {
    return [
      {
        name: 'PowerShell',
        command: 'powershell',
        args: (file) => [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(New-Object Media.SoundPlayer '${file.replaceAll("'", "''")}').PlaySync()`,
        ],
      },
    ]
  }

  return [
    { name: 'pw-play', command: 'pw-play', args: (file) => [file] },
    { name: 'paplay', command: 'paplay', args: (file) => [file] },
  ]
}

/**
Whether a command can be found on PATH.
*/
export const isOnPath = (
  command: string,
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean => {
  if (command.includes('/') || command.includes('\\')) {
    return isExecutable(command)
  }

  const directories = (environment['PATH'] ?? '')
    .split(path.delimiter)
    .filter(Boolean)
  const extensions =
    platform === 'win32'
      ? (environment['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';')
      : ['']
  return directories.some((directory) =>
    extensions.some((extension) =>
      isExecutable(path.join(directory, command + extension))
    )
  )
}

const isExecutable = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

const splitCommand = (command: string): string[] =>
  command.trim().split(/\s+/v).filter(Boolean)

/**
Parse a custom file player such as `"mpv --really-quiet {file}"`. The file
is appended unless the command contains `{file}`.
*/
export const parseFilePlayer = (command: string): FilePlayer | undefined => {
  const [bin, ...rest] = splitCommand(command)
  if (bin === undefined) {
    return undefined
  }

  return {
    name: path.basename(bin),
    command: bin,
    args: (file) =>
      rest.includes('{file}')
        ? rest.map((part) => (part === '{file}' ? file : part))
        : [...rest, file],
  }
}

/**
Parse a custom stream player. `{rate}` and `{channels}` are replaced with
the sample rate and channel count.
*/
export const parseStreamPlayer = (
  command: string
): StreamPlayer | undefined => {
  const [bin, ...rest] = splitCommand(command)
  if (bin === undefined) {
    return undefined
  }

  return {
    name: path.basename(bin),
    command: bin,
    args: (rate, channels) =>
      rest.map((part) =>
        part
          .replaceAll('{rate}', () => String(rate))
          .replaceAll('{channels}', () => String(channels))
      ),
    latency: 0.05,
  }
}
