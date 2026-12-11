import { Buffer } from 'node:buffer'
import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import {
  isOnPath,
  parseStreamPlayer,
  streamPlayers,
  type StreamPlayer,
} from './players.js'
import { toInt16 } from './wav.js'

export const SAMPLE_RATE = 44_100
export const CHANNELS = 2

export type Clock = () => number

export type Timers = {
  repeat: (callback: () => void, ms: number) => unknown
  clearRepeat: (handle: unknown) => void
}

export const realClock: Clock = () => performance.now() / 1000

export const realTimers: Timers = {
  repeat: (callback, ms) => setInterval(callback, ms),
  clearRepeat(handle) {
    clearInterval(handle as NodeJS.Timeout)
  },
}

/**
Makes the audio: the engine. `frame` is the next frame `render` returns.
*/
export type Renderer = {
  readonly frame: number
  render(frames: number): Float32Array
}

/**
Something that takes raw 16-bit audio: normally a player's standard input.
*/
export type Sink = {
  write(chunk: Uint8Array): boolean
  onDrain(callback: () => void): void
  close(): void
}

export type AudioOutput = {
  readonly kind: 'stream' | 'silent'
  readonly name: string
  /**
  Seconds between rendering a frame and hearing it.
  */
  readonly latency: number
  onProblem?: (message: string) => void
  /**
  The engine frame being heard right now, for placing recorded notes where
  the player heard them.
  */
  heardFrame(): number
  close(): void
}

export type StreamOutputOptions = {
  name: string
  sink: Sink
  renderer: Renderer
  kind?: AudioOutput['kind']
  /**
  Seconds of audio to keep rendered ahead of the clock.
  */
  lead?: number
  sinkLatency?: number
  clock?: Clock
  timers?: Timers
  sampleRate?: number
}

/**
Pulls audio from the engine a few milliseconds ahead of the clock and
streams it to one long-running player. Events are placed on exact frames,
so loops stay in time however busy the screen is.
*/
export class StreamOutput implements AudioOutput {
  readonly kind: AudioOutput['kind']
  readonly name: string
  readonly latency: number
  onProblem?: (message: string) => void
  private readonly sink: Sink
  private readonly renderer: Renderer
  private readonly lead: number
  private readonly sinkLatency: number
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly sampleRate: number
  private startedAt: number
  private blocked = false
  private readonly interval: unknown

  constructor(options: StreamOutputOptions) {
    this.name = options.name
    this.kind = options.kind ?? 'stream'
    this.sink = options.sink
    this.renderer = options.renderer
    this.lead = options.lead ?? 0.04
    this.sinkLatency = options.sinkLatency ?? 0.05
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.sampleRate = options.sampleRate ?? SAMPLE_RATE
    this.latency = this.lead + this.sinkLatency
    this.startedAt = this.clock() - this.renderer.frame / this.sampleRate
    this.sink.onDrain(() => {
      this.blocked = false
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, 5)
  }

  private now(): number {
    return this.clock() - this.startedAt
  }

  heardFrame(): number {
    return Math.max(
      0,
      Math.round((this.now() - this.sinkLatency) * this.sampleRate)
    )
  }

  close(): void {
    this.timers.clearRepeat(this.interval)
    this.sink.close()
  }

  /**
  Render audio up to `lead` seconds past the clock and hand it to the sink.
  */
  pump(): void {
    if (this.blocked) {
      return
    }

    const wanted = Math.floor((this.now() + this.lead) * this.sampleRate)
    let frames = wanted - this.renderer.frame
    if (frames <= 0) {
      return
    }

    // After a long stall, skip ahead instead of dumping a backlog.
    const maxFrames = Math.round(this.sampleRate * 0.25)
    if (frames > maxFrames) {
      this.realign(0)
      frames = Math.round(this.lead * this.sampleRate)
    }

    if (this.kind === 'silent') {
      // Nothing to play, but the engine still keeps time.
      this.renderer.render(frames)
      return
    }

    const audio = this.renderer.render(frames)

    const pcm = Buffer.alloc(audio.length * 2)
    for (const [index, element] of audio.entries()) {
      pcm.writeInt16LE(toInt16(element), index * 2)
    }

    if (!this.sink.write(pcm)) {
      this.blocked = true
    }
  }

  /**
  Move the clock so that the engine is `ahead` seconds ahead of it.
  */
  private realign(ahead = this.lead): void {
    this.startedAt =
      this.clock() - this.renderer.frame / this.sampleRate + ahead
  }
}

/**
A sink that writes to a child process's standard input.
*/
export const processSink = (child: ChildProcess): Sink => {
  const stdin = child.stdin!
  stdin.on('error', () => {
    // The player quit; the exit handler reports it.
  })
  return {
    write: (chunk) => !stdin.writable || stdin.write(chunk),
    onDrain(callback) {
      stdin.on('drain', callback)
    },
    close() {
      stdin.end()
      child.kill()
    },
  }
}

export const nullSink: Sink = {
  write: () => true,
  onDrain() {
    // Never blocks.
  },
  close() {
    // Nothing to close.
  },
}

/**
No sound, but the engine still runs on the clock, so loops play and the
screen moves.
*/
export const silentOutput = (
  renderer: Renderer,
  options: Partial<StreamOutputOptions> = {}
): StreamOutput =>
  new StreamOutput({
    name: 'off',
    sink: nullSink,
    sinkLatency: 0,
    ...options,
    renderer,
    kind: 'silent',
  })

export type OpenOutputOptions = {
  /**
  A player name such as "pacat" or "sox", or "none".
  */
  prefer?: string
  /**
  A custom stream command (raw s16le stereo audio on stdin).
  */
  streamCommand?: string
  /**
  Override the estimated output latency, in seconds.
  */
  latency?: number
  platform?: NodeJS.Platform
}

export type OpenedOutput = {
  output: AudioOutput
  /**
  Why better outputs were skipped, if any were tried and failed.
  */
  problems: string[]
}

/**
A stream player is needed: a synth can't be played one file at a time.
These are the ones to suggest when none is installed.
*/
export const installHint = (
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform === 'darwin') {
    return 'Install sox (brew install sox) or ffmpeg to hear tBand.'
  }

  if (platform === 'win32') {
    return 'Install sox or ffmpeg and put it on your PATH to hear tBand.'
  }

  return 'Install pulseaudio-utils (pacat), alsa-utils (aplay), sox or ffmpeg to hear tBand.'
}

/**
Find the best way to make sound here: the first stream player that is
installed and starts, else silence.
*/
export const openOutput = async (
  renderer: Renderer,
  options: OpenOutputOptions = {}
): Promise<OpenedOutput> => {
  const problems: string[] = []
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return { output: silentOutput(renderer), problems }
  }

  const candidates: StreamPlayer[] = []
  const custom =
    options.streamCommand === undefined
      ? undefined
      : parseStreamPlayer(options.streamCommand)
  if (custom) {
    candidates.push(custom)
  } else {
    candidates.push(
      ...streamPlayers(platform).filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  let found = false
  for (const player of candidates) {
    if (!isOnPath(player.command)) {
      if (player === custom) {
        problems.push(`Couldn't find ${player.command}`)
      }

      continue
    }

    found = true
    // eslint-disable-next-line no-await-in-loop -- try players one at a time
    const result = await startStreamPlayer(player, renderer, options.latency)
    if (typeof result === 'string') {
      problems.push(result)
      continue
    }

    return { output: result, problems }
  }

  if (prefer !== undefined && !found) {
    problems.push(`${prefer} isn't installed or isn't a known player`)
  }

  if (!found && custom === undefined) {
    problems.push(installHint(platform))
  }

  return { output: silentOutput(renderer), problems }
}

/**
Start a stream player and give it a moment: one with no audio device
usually quits straight away.
*/
const startStreamPlayer = async (
  player: StreamPlayer,
  renderer: Renderer,
  latency?: number
): Promise<StreamOutput | string> =>
  new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(player.command, player.args(SAMPLE_RATE, CHANNELS), {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolve(`${player.name}: ${String(error)}`)
      return
    }

    let errorText = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      errorText += chunk
    })

    let settled = false
    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      output.close()
      resolve(`${player.name}: ${reason}`)
    }

    // Start streaming at once so the player has data to open with.
    const output = new StreamOutput({
      name: player.name,
      sink: processSink(child),
      renderer,
      sinkLatency: latency ?? player.latency,
    })

    child.once('error', (error) => {
      fail(error.message)
    })
    child.once('exit', (code) => {
      const reason = errorText.trim().split('\n', 1)[0]
      fail(
        reason === undefined || reason === ''
          ? `quit with code ${String(code)}`
          : reason
      )
    })

    const timer = setTimeout(() => {
      settled = true
      child.stderr?.removeAllListeners('data')
      child.stderr?.resume()
      child.once('exit', () => {
        output.onProblem?.(`${player.name} stopped, so there's no sound`)
      })
      process.once('exit', () => {
        child.kill()
      })
      resolve(output)
    }, 300)
  })
