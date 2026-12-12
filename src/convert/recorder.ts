import { Buffer } from 'node:buffer'
import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import { isOnPath } from '@gfargo/tsoundkit/players'

export const RECORD_RATE = 44_100

export type RecorderCommand = {
  name: string
  command: string
  args: string[]
}

/**
Programs that can record the default microphone as raw 16-bit mono audio
to stdout, most dependable first.
*/
export const recorderCommands = (
  platform: NodeJS.Platform = process.platform
): RecorderCommand[] => {
  const rate = String(RECORD_RATE)
  const sox: RecorderCommand = {
    name: 'rec',
    command: 'rec',
    args: [
      '-q',
      '-t',
      'raw',
      '-r',
      rate,
      '-e',
      'signed',
      '-b',
      '16',
      '-c',
      '1',
      '-',
    ],
  }
  const ffmpegInput: Record<string, string[]> = {
    darwin: ['-f', 'avfoundation', '-i', ':0'],
    linux: ['-f', 'pulse', '-i', 'default'],
    win32: ['-f', 'dshow', '-i', 'audio=default'],
  }
  const ffmpeg: RecorderCommand = {
    name: 'ffmpeg',
    command: 'ffmpeg',
    args: [
      '-loglevel',
      'quiet',
      ...(ffmpegInput[platform] ?? ffmpegInput['linux']!),
      '-ac',
      '1',
      '-ar',
      rate,
      '-f',
      's16le',
      '-',
    ],
  }
  if (platform === 'linux') {
    return [
      {
        name: 'parec',
        command: 'parec',
        args: [
          '--raw',
          '--format=s16le',
          `--rate=${rate}`,
          '--channels=1',
          '--latency-msec=20',
        ],
      },
      sox,
      {
        name: 'arecord',
        command: 'arecord',
        args: ['-q', '-f', 'S16_LE', '-r', rate, '-c', '1', '-t', 'raw'],
      },
      ffmpeg,
    ]
  }

  return [sox, ffmpeg]
}

/**
The first recorder on PATH, or a custom one from `--mic "cmd args"`.
*/
export const findRecorder = (
  custom?: string,
  platform: NodeJS.Platform = process.platform
): RecorderCommand | undefined => {
  if (custom !== undefined && custom !== '') {
    const [command, ...rest] = custom.trim().split(/\s+/v)
    return command === undefined || command === ''
      ? undefined
      : { name: command, command, args: rest }
  }

  return recorderCommands(platform).find((recorder) =>
    isOnPath(recorder.command, process.env, platform)
  )
}

export type Capture = {
  /**
  Everything recorded so far, as mono samples from -1 to 1.
  */
  samples: () => Float32Array
  /**
  How many samples have arrived.
  */
  count: () => number
  stop: () => Promise<void>
  /**
  Called with the size of the first block of audio, as it arrives.
  */
  onFirstData?: (samples: number) => void
  onError?: (message: string) => void
}

/**
Start recording from the microphone.
*/
export const startCapture = (recorder: RecorderCommand): Capture => {
  const chunks: Uint8Array[] = []
  let length = 0
  let child: ChildProcess | undefined
  let leftover: Uint8Array | undefined
  const capture: Capture = {
    samples() {
      const all = Buffer.concat(chunks)
      const result = new Float32Array(Math.floor(all.length / 2))
      for (let index = 0; index < result.length; index++) {
        result[index] = all.readInt16LE(index * 2) / 32_768
      }

      return result
    },
    count: () => length,
    async stop() {
      if (child?.exitCode !== null) {
        return
      }

      const exited = new Promise<void>((resolve) => {
        child!.once('exit', () => {
          resolve()
        })
      })
      child.kill()
      await Promise.race([
        exited,
        new Promise((resolve) => {
          setTimeout(resolve, 500)
        }),
      ])
    },
  }
  try {
    child = spawn(recorder.command, recorder.args, {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (error) {
    queueMicrotask(() => capture.onError?.((error as Error).message))
    return capture
  }

  child.on('error', (error) => {
    capture.onError?.(`${recorder.name} couldn't start: ${error.message}`)
  })
  child.stdout?.on('data', (chunk: Uint8Array) => {
    let data = chunk
    if (leftover) {
      data = Buffer.concat([leftover, chunk])
      leftover = undefined
    }

    if (data.length % 2 === 1) {
      leftover = data.subarray(-1)
      data = data.subarray(0, -1)
    }

    if (length === 0 && data.length > 0) {
      capture.onFirstData?.(data.length / 2)
    }

    chunks.push(data)
    length += data.length / 2
  })
  return capture
}
