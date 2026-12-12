import { Buffer } from 'node:buffer'
import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import {
  isOnPath,
  parseStreamPlayer,
  streamPlayers,
  type PlayerProgress,
  type StreamPlayer,
} from './players.js'
import { toInt16 } from './wav.js'

export const SAMPLE_RATE = 44_100
export const CHANNELS = 2

export type Clock = () => number

/**
How far a player may run ahead of the clock (short of audio) before the
clock jumps forward to match. Reports come every few hundredths of a
second, so this keeps small jitter from moving the clock.
*/
const PLAYER_SYNC_TOLERANCE = 0.02

/**
How much audio may wait in front of a player beyond the lead before the
clock pulls back to drain it.
*/
const PLAYER_BACKLOG_TOLERANCE = 0.06

/**
How much audio, besides the lead, tBand keeps waiting for a player past
what it says it has read. With less, SoX's sound broke up on a busy test
machine.
*/
export const READ_HEADROOM = 0.09

/**
How far ahead of the second a player is playing tBand writes, when the
player reports that rather than how much it has read: enough for its sound
device and the next chunk it decodes, so it never runs dry.
*/
export const PLAY_HEADROOM = 0.12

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
  /**
  The engine frame the player's first second of audio starts at: players
  count what they've read from their own start.
  */
  private readonly firstFrame: number
  private blocked = false
  /**
  The player has quit: keep the engine running on the clock, with no sound.
  */
  private stopped = false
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
    this.firstFrame = this.renderer.frame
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
  The player quit. Its pipe will never drain, so stop writing to it and keep
  the engine on the clock, or the loop, metronome and playhead would freeze.
  */
  playerStopped(): void {
    this.stopped = true
    this.blocked = false
  }

  /**
  Line the clock up with how far the player has really got. The clock
  otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every sound plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    const playerSeconds =
      'readSeconds' in progress
        ? progress.readSeconds +
          READ_HEADROOM +
          this.firstFrame / this.sampleRate
        : 'playingSeconds' in progress
          ? progress.playingSeconds +
            PLAY_HEADROOM +
            this.firstFrame / this.sampleRate
          : (this.renderer.frame - progress.queuedBytes / (CHANNELS * 2)) /
            this.sampleRate
    const drift = playerSeconds - this.now()
    // Catch up at once when the player is short of audio, but pull back only
    // from a real pile-up: nudging back on every report starves the player
    // in between and the sound breaks up.
    if (drift > PLAYER_SYNC_TOLERANCE || drift < -PLAYER_BACKLOG_TOLERANCE) {
      this.startedAt = this.clock() - playerSeconds
    }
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

    if (this.kind === 'silent' || this.stopped) {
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
    let partial = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        const progress = player.progress?.(line)
        if (progress) {
          output.syncToPlayer(progress)
        } else if (!settled && line.trim() !== '') {
          errorText += line + '\n'
        }
      }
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
      const lines = errorText.trim().split('\n')
      const reason = lines.find((line) => /fail|error/iv.test(line)) ?? lines[0]
      fail(
        reason === undefined || reason === ''
          ? `quit with code ${String(code)}`
          : reason
      )
    })

    const timer = setTimeout(() => {
      settled = true
      child.once('exit', () => {
        output.playerStopped()
        output.onProblem?.(`${player.name} stopped, so there's no sound`)
      })
      process.once('exit', () => {
        child.kill()
      })
      resolve(output)
    }, 300)
  })
