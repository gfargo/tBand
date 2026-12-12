import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import {
  isOnPath,
  parseStreamPlayer,
  streamPlayers,
  type PlayerProgress,
  type StreamPlayer,
} from '@gfargo/tsoundkit/players'
import { Pcm16Encoder } from '@gfargo/tsoundkit/wav'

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

/**
Seconds a player that has been playing may leave its pipe full, and report no
progress, before it counts as stuck and is replaced.
*/
export const STUCK_AFTER = 1.5

/**
Seconds a new player may take to start reading. Opening a sound device can
take a second or more (on macOS especially), and a player ended for that
starts slowly again, so it is given far longer than one that stalls later.
*/
export const STARTUP_SECONDS = 8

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
  /**
  Frames between mixing a frame and it coming out of `render`, such as a
  limiter's look-ahead.
  */
  readonly latency?: number
  render(frames: number): Float32Array
}

/**
Something that takes raw 16-bit audio: normally a player's standard input.
*/
export type Sink = {
  write(chunk: Uint8Array): boolean
  onDrain(callback: () => void): void
  /**
  Stop the player now, dropping what it still holds.
  */
  close(): void
  /**
  End the stream but let the player play what it holds, so a fade written
  last is heard. Sinks without it are closed instead.
  */
  finish?(): void
}

/**
Seconds over which the sound fades out when the output closes, so quitting
mid-song stops without a click.
*/
export const CLOSE_FADE_SECONDS = 0.012

export type AudioOutput = {
  readonly kind: 'stream' | 'silent'
  /**
  The player sound goes to. It changes when one quits and another takes
  over.
  */
  readonly name: string
  /**
  Seconds between rendering a frame and hearing it.
  */
  readonly latency: number
  onProblem?: (message: string) => void
  /**
  News worth showing that isn't a problem, such as sound moving to another
  player.
  */
  onNotice?: (message: string) => void
  /**
  The engine frame being heard right now, for placing recorded notes where
  the player heard them.
  */
  heardFrame(): number
  /**
  The engine frame for a note played live now. Every key lands the same
  time after it is pressed, wherever it falls between renders.
  */
  playFrame(): number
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
  /**
  Seconds a new player may take to start reading. For tests.
  */
  startupSeconds?: number
}

/**
Pulls audio from the engine a few milliseconds ahead of the clock and
streams it to one long-running player. Events are placed on exact frames,
so loops stay in time however busy the screen is.
*/
export class StreamOutput implements AudioOutput {
  readonly kind: AudioOutput['kind']
  onProblem?: (message: string) => void
  onNotice?: (message: string) => void
  /**
  Called once when the player has stopped reading and should be replaced:
  it has read nothing for `STARTUP_SECONDS` since it started, or, once it
  has been reading, left its pipe full for `STUCK_AFTER` seconds.
  */
  onStuck?: () => void
  private playerName: string
  private sink: Sink
  private readonly encoder = new Pcm16Encoder()
  private readonly renderer: Renderer
  private readonly lead: number
  private sinkLatency: number
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly sampleRate: number
  private startedAt: number
  /**
  The engine frame the player's first second of audio starts at: players
  count what they've read from their own start.
  */
  private firstFrame: number
  private blocked = false
  /**
  When the pipe filled up, on the clock, while it stays full.
  */
  private blockedSince: number | undefined
  private stuckReported = false
  /**
  Whether the current player has shown that it reads: it drained, or
  reported progress.
  */
  private playerReading = false
  /**
  When the current player last reported progress.
  */
  private lastProgressAt: number | undefined
  /**
  When the current player was given the stream.
  */
  private playerStartedAt: number
  private readonly startupSeconds: number
  /**
  The player has quit: keep the engine running on the clock, with no sound.
  */
  private stopped = false
  private closed = false
  private readonly interval: unknown

  constructor(options: StreamOutputOptions) {
    this.playerName = options.name
    this.kind = options.kind ?? 'stream'
    this.sink = options.sink
    this.renderer = options.renderer
    this.lead = options.lead ?? 0.04
    this.sinkLatency = options.sinkLatency ?? 0.05
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.sampleRate = options.sampleRate ?? SAMPLE_RATE
    this.startupSeconds = options.startupSeconds ?? STARTUP_SECONDS
    this.playerStartedAt = this.clock()
    this.startedAt = this.clock() - this.renderer.frame / this.sampleRate
    this.firstFrame = this.renderer.frame
    this.listenForDrain(this.sink)
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, 5)
  }

  get name(): string {
    return this.playerName
  }

  get latency(): number {
    return this.lead + this.renderDelay + this.sinkLatency
  }

  /**
  Seconds the renderer holds audio back, as its limiter looks ahead.
  */
  private get renderDelay(): number {
    return (this.renderer.latency ?? 0) / this.sampleRate
  }

  get isClosed(): boolean {
    return this.closed
  }

  /**
  Whether `sink` is the one sound goes to now, so a player that has been
  replaced can't move the clock with its last progress reports.
  */
  usesSink(sink: Sink): boolean {
    return this.sink === sink
  }

  /**
  Send sound to a new player from here on. The engine, its clock and
  everything scheduled on it carry on: the new player counts its progress
  from the frame it starts at.
  */
  replacePlayer(
    sink: Sink,
    name: string,
    sinkLatency = this.sinkLatency
  ): void {
    this.sink = sink
    this.playerName = name
    this.sinkLatency = sinkLatency
    this.firstFrame = this.renderer.frame
    this.stopped = false
    this.blocked = false
    this.blockedSince = undefined
    this.stuckReported = false
    this.playerReading = false
    this.lastProgressAt = undefined
    this.playerStartedAt = this.clock()
    this.listenForDrain(sink)
    this.pump()
  }

  private now(): number {
    return this.clock() - this.startedAt
  }

  playFrame(): number {
    return Math.max(
      this.renderer.frame,
      Math.round((this.now() + this.lead) * this.sampleRate)
    )
  }

  heardFrame(): number {
    return Math.max(
      0,
      Math.round(
        (this.now() - this.renderDelay - this.sinkLatency) * this.sampleRate
      )
    )
  }

  close(): void {
    this.closed = true
    this.timers.clearRepeat(this.interval)
    if (this.blocked || this.stopped || this.kind === 'silent') {
      this.sink.close()
      return
    }

    // One last stretch that dies away to silence: cutting a player off
    // mid-wave clicks.
    const frames = Math.round(CLOSE_FADE_SECONDS * this.sampleRate)
    const audio = this.renderer.render(frames)
    for (let frame = 0; frame < frames; frame++) {
      const gain = 0.5 + 0.5 * Math.cos((Math.PI * (frame + 1)) / frames)
      audio[frame * CHANNELS] = audio[frame * CHANNELS]! * gain
      audio[frame * CHANNELS + 1] = audio[frame * CHANNELS + 1]! * gain
    }

    this.sink.write(this.encoder.encode(audio))
    if (this.sink.finish) {
      this.sink.finish()
    } else {
      this.sink.close()
    }
  }

  /**
  The player quit. Its pipe will never drain, so stop writing to it and keep
  the engine on the clock, or the loop, metronome and playhead would freeze.
  */
  playerStopped(name = this.playerName): void {
    this.playerName = name
    this.stopped = true
    this.blocked = false
    this.blockedSince = undefined
  }

  /**
  Line the clock up with how far the player has really got. The clock
  otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every sound plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    this.playerReading = true
    this.lastProgressAt = this.clock()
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
      this.checkStuck()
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
    if (this.sink.write(this.encoder.encode(audio))) {
      return
    }

    this.blocked = true
    this.blockedSince = this.clock()
  }

  private listenForDrain(sink: Sink): void {
    sink.onDrain(() => {
      if (sink !== this.sink) {
        // A player that has been replaced.
        return
      }

      this.blocked = false
      this.blockedSince = undefined
      this.playerReading = true
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
  }

  /**
  A player that leaves its pipe full for long has stopped reading: say so
  once, so it can be replaced.
  */
  private checkStuck(): void {
    if (this.stuckReported || this.blockedSince === undefined) {
      return
    }

    // A player still opening its sound device reads nothing yet: give it
    // time. One that has been playing is stuck once it takes nothing and
    // reports nothing for a while.
    const waiting = this.playerReading
      ? this.clock() -
        Math.max(this.blockedSince, this.lastProgressAt ?? -Infinity)
      : this.clock() - this.playerStartedAt
    if (waiting < (this.playerReading ? STUCK_AFTER : this.startupSeconds)) {
      return
    }

    this.stuckReported = true
    this.onStuck?.()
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
    finish() {
      // Players stop on their own once they have played everything. One
      // that does not is stopped a little later, unless tBand has quit.
      stdin.end()
      setTimeout(() => {
        child.kill()
      }, 2000).unref()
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
  For tests: how players are started and found, and how long one must
  keep running to count as started.
  */
  spawnProcess?: typeof spawn
  isInstalled?: (command: string) => boolean
  settleMs?: number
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
The names `--output` accepts here: each stream player, plus "none".
*/
export const outputNames = (
  platform: NodeJS.Platform = process.platform
): string[] => [
  ...streamPlayers(platform, 'tBand').map((player) => player.name),
  'none',
]

/**
Why `--output` can't be used, or nothing when it is a known name.
*/
export const outputNameProblem = (
  name: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined => {
  if (
    name === undefined ||
    name === 'off' ||
    outputNames(platform).includes(name)
  ) {
    return undefined
  }

  return `--output must be one of: ${outputNames(platform).join(', ')}`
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
      ...streamPlayers(platform, 'tBand').filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  const launch: LaunchOptions = {
    spawnProcess: options.spawnProcess ?? spawn,
    settleMs: options.settleMs ?? SETTLE_MS,
    latency: options.latency,
  }
  const isInstalled = options.isInstalled ?? isOnPath
  let found = false
  for (const player of candidates) {
    if (!isInstalled(player.command)) {
      if (player === custom) {
        problems.push(`Couldn't find ${player.command}`)
      }

      continue
    }

    found = true
    // eslint-disable-next-line no-await-in-loop -- try players one at a time
    const result = await startStreamPlayer(player, renderer, launch)
    if (typeof result === 'string') {
      problems.push(result)
      continue
    }

    const { output, child } = result
    superviseStreamPlayers(output, player, child, {
      ...launch,
      candidates: candidates.filter((candidate) =>
        isInstalled(candidate.command)
      ),
    })
    return { output, problems }
  }

  if (!found && custom === undefined) {
    if (prefer === undefined) {
      problems.push(installHint(platform))
    } else {
      const installed = streamPlayers(platform, 'tBand')
        .filter((player) => isInstalled(player.command))
        .map((player) => player.name)
      problems.push(
        installed.length > 0
          ? `${prefer} isn't installed. Installed here: ${installed.join(', ')}`
          : `${prefer} isn't installed. ${installHint(platform)}`
      )
    }
  }

  return { output: silentOutput(renderer), problems }
}

/**
How long a new player must keep running to count as started: one with no
audio device usually quits straight away.
*/
const SETTLE_MS = 300

/**
Players to give up on: at most this many switches within `SWITCH_WINDOW`
seconds, so a player that keeps dying can't spawn processes in a loop.
*/
export const MAX_SWITCHES = 3
const SWITCH_WINDOW = 60

export type LaunchOptions = {
  spawnProcess: typeof spawn
  settleMs: number
  latency?: number
}

/**
Why a player failed: the last line it printed about a failure or error,
since ALSA and the like print setup noise with the same words first.
*/
export const failureReason = (
  errorText: string,
  code: number | undefined
): string => {
  const lines = errorText
    .trim()
    .split('\n')
    .filter((line) => line.trim() !== '')
  const reason =
    lines.findLast((line) => /fail|error/iv.test(line)) ?? lines.at(-1)
  return reason ?? `quit with code ${String(code)}`
}

/**
Start a player, hand its input to `attach` at once so it has audio to open
with, and give it a moment. Resolves to the running process, or why it
failed to start.
*/
export const launchPlayer = async (
  player: StreamPlayer,
  options: LaunchOptions,
  attach: (sink: Sink) => void,
  onProgress: (progress: PlayerProgress, sink: Sink) => void
): Promise<ChildProcess | string> =>
  new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = options.spawnProcess(
        player.command,
        player.args(SAMPLE_RATE, CHANNELS),
        {
          stdio: ['pipe', 'ignore', 'pipe'],
          windowsHide: true,
        }
      )
    } catch (error) {
      resolve(String(error))
      return
    }

    const sink = processSink(child)
    let settled = false
    let errorText = ''
    let partial = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        const progress = player.progress?.(line)
        if (progress) {
          onProgress(progress, sink)
        } else if (!settled && line.trim() !== '') {
          errorText += line + '\n'
        }
      }
    })

    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      sink.close()
      resolve(reason)
    }

    child.once('error', (error) => {
      fail(error.message)
    })
    child.once('exit', (code) => {
      fail(failureReason(errorText, code ?? undefined))
    })
    attach(sink)
    const timer = setTimeout(() => {
      if (settled) {
        return
      }

      settled = true
      resolve(child)
    }, options.settleMs)
  })

/**
Start the first player and the output that streams to it.
*/
const startStreamPlayer = async (
  player: StreamPlayer,
  renderer: Renderer,
  options: LaunchOptions
): Promise<string | { output: StreamOutput; child: ChildProcess }> => {
  let output: StreamOutput | undefined
  const result = await launchPlayer(
    player,
    options,
    (sink) => {
      output = new StreamOutput({
        name: player.name,
        sink,
        renderer,
        sinkLatency: options.latency ?? player.latency,
      })
    },
    (progress, sink) => {
      if (output?.usesSink(sink)) {
        output.syncToPlayer(progress)
      }
    }
  )
  if (typeof result === 'string') {
    output?.close()
    return `${player.name}: ${result}`
  }

  return { output: output!, child: result }
}

/**
Keep sound going when a player quits or stops reading: start it again, or
the next player that would have been tried, on the same output, so loops,
the metronome and the playhead never miss a beat.
*/
export const superviseStreamPlayers = (
  output: StreamOutput,
  first: StreamPlayer,
  firstChild: ChildProcess,
  options: LaunchOptions & {
    /**
    The players that may take over, in order of preference. A player picked
    with --output or --stream is the only one here.
    */
    candidates: StreamPlayer[]
    clock?: Clock
  }
): void => {
  const clock = options.clock ?? realClock
  const switches: number[] = []
  let current = { player: first, child: firstChild }

  const killCurrent = () => {
    current.child.kill()
  }

  process.once('exit', killCurrent)

  // A player that stops reading is killed, and its exit starts the switch.
  output.onStuck = () => {
    current.child.kill('SIGKILL')
  }

  const replace = async (lost: StreamPlayer): Promise<void> => {
    output.playerStopped()
    if (output.isClosed) {
      process.off('exit', killCurrent)
      return
    }

    const now = clock()
    while (switches.length > 0 && now - switches[0]! > SWITCH_WINDOW) {
      switches.shift()
    }

    if (switches.length >= MAX_SWITCHES) {
      output.onProblem?.(
        `${lost.name} keeps stopping, so there's no sound. Restart tBand to try again.`
      )
      return
    }

    // The same player first: it may only have hiccupped.
    const order = [
      lost,
      ...options.candidates.filter((player) => player.name !== lost.name),
    ]
    for (const player of order) {
      // eslint-disable-next-line no-await-in-loop -- try players one at a time
      const result = await launchPlayer(
        player,
        options,
        (sink) => {
          output.replacePlayer(
            sink,
            player.name,
            options.latency ?? player.latency
          )
        },
        (progress, sink) => {
          if (output.usesSink(sink)) {
            output.syncToPlayer(progress)
          }
        }
      )
      if (output.isClosed) {
        if (typeof result !== 'string') {
          result.kill()
        }

        process.off('exit', killCurrent)
        return
      }

      if (typeof result === 'string') {
        output.playerStopped()
        continue
      }

      switches.push(clock())
      watch({ player, child: result })
      output.onNotice?.(
        player.name === lost.name
          ? `${lost.name} stopped, so it was started again`
          : `${lost.name} stopped, so sound moved to ${player.name}`
      )
      return
    }

    output.playerStopped(lost.name)
    output.onProblem?.(
      `${lost.name} stopped and no other player started, so there's no sound`
    )
  }

  const watch = (next: { player: StreamPlayer; child: ChildProcess }) => {
    current = next
    next.child.once('exit', () => {
      if (current === next) {
        void replace(next.player)
      }
    })
  }

  watch(current)
}
