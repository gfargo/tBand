import process from 'node:process'
import {
  installHint,
  isOnPath,
  parseStreamPlayer,
  streamPlayers,
  unavailablePlayer,
} from '@gfargo/tsoundkit/players'
import {
  AudioStream,
  openStream,
  type AudioStreamOptions,
  type Renderer,
} from '@gfargo/tsoundkit/stream'

export const SAMPLE_RATE = 44_100
export const CHANNELS = 2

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

/**
The output of tBand over a shared audio stream, which pulls audio from the engine
a few milliseconds ahead of the clock and keeps it playing when a player
stops. A silent output is a stream with no player: the engine still keeps
time, so loops play and the screen moves.
*/
export class StreamOutput implements AudioOutput {
  onProblem?: (message: string) => void
  onNotice?: (message: string) => void
  /**
  Every player stopped and none would start again: sound is off for good.
  */
  private gaveUp = false

  constructor(
    readonly stream: AudioStream,
    readonly kind: AudioOutput['kind'] = 'stream'
  ) {}

  get name(): string {
    return this.gaveUp ? 'off' : this.stream.name
  }

  get latency(): number {
    return this.stream.latency
  }

  heardFrame(): number {
    return this.stream.heardFrame()
  }

  playFrame(): number {
    return this.stream.playFrame()
  }

  /**
  Seconds on the stream's clock for the frame reaching the player now,
  before the player's own delay. A sound sent at `t` is heard the player's
  latency later, which is what a latency check measures.
  */
  sentTime(): number {
    return this.stream.now() - this.stream.renderDelay / SAMPLE_RATE
  }

  /**
  Pass on news of the player: sound moved to `name`, or stopped for good.
  */
  playerChanged(name: string | undefined, message: string): void {
    if (name === undefined) {
      this.gaveUp = true
      this.onProblem?.(message)
    } else {
      this.onNotice?.(message)
    }
  }

  /**
  Stop the sound. The last few milliseconds fade out, so quitting mid-song
  doesn't click.
  */
  close(): void {
    this.stream.close()
  }
}

/**
No sound, but the engine still runs on the clock, so loops play and the
screen moves.
*/
export const silentOutput = (
  renderer: Renderer,
  options: Partial<Omit<AudioStreamOptions, 'renderer'>> = {}
): StreamOutput =>
  new StreamOutput(
    new AudioStream({
      sampleRate: SAMPLE_RATE,
      channels: CHANNELS,
      sinkLatency: 0,
      ...options,
      name: 'off',
      renderer,
      sink: undefined,
      // The engine limits its own output.
      limiter: false,
    }),
    'silent'
  )

export type OpenOutputOptions = {
  /**
  The playerBuffer setting, passed to streamPlayers as bufferScale.
  */
  playerBuffer?: number
  /**
  A player name such as "pacat" or "sox", or "none".
  */
  prefer?: string
  /**
  For tests: how players are found, and how long one must keep running to
  count as started.
  */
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
The names `--output` accepts here: each stream player, plus "none".
*/
export const outputNames = (
  platform: NodeJS.Platform = process.platform
): string[] => [
  ...streamPlayers(platform, 'tBand').map((player) => player.name),
  'none',
]

/**
Why an output name can't be used, worded to follow the flag's or setting's
name, or nothing when it is a known name.
*/
export const outputNameReason = (
  name: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined =>
  name === undefined || name === 'off' || outputNames(platform).includes(name)
    ? undefined
    : `must be one of: ${outputNames(platform).join(', ')}`

/**
Why `--output` can't be used, or nothing when it is a known name.
*/
export const outputNameProblem = (
  name: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined => {
  const reason = outputNameReason(name, platform)
  return reason === undefined ? undefined : `--output ${reason}`
}

/**
Find the best way to make sound here: the first stream player that is
installed and starts, else silence. A player that stops later hands the
sound to the next, so loops, the metronome and the playhead never miss a
beat.
*/
export const openOutput = async (
  renderer: Renderer,
  options: OpenOutputOptions = {}
): Promise<OpenedOutput> => {
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return { output: silentOutput(renderer), problems: [] }
  }

  const custom =
    options.streamCommand === undefined
      ? undefined
      : parseStreamPlayer(options.streamCommand)
  const known = streamPlayers(platform, 'tBand', {
    bufferScale: options.playerBuffer,
  })
  // A player picked with --output or --stream is the only one tried.
  const players = custom
    ? [custom]
    : known.filter((player) => prefer === undefined || player.name === prefer)
  const isInstalled = options.isInstalled ?? isOnPath
  const available = (player: { command: string }) => isInstalled(player.command)
  let output: StreamOutput | undefined
  const opened = await openStream({
    appName: 'tBand',
    renderer,
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
    players,
    available,
    settleMs: options.settleMs,
    playerLatency: options.latency,
    // The engine limits its own output: it bounces songs offline too.
    limiter: false,
    onChange(name, message) {
      output?.playerChanged(name, message)
    },
  })
  if (opened.stream) {
    output = new StreamOutput(opened.stream)
    return { output, problems: opened.problems }
  }

  const problems = [...opened.problems]
  // Nothing was tried: no player here, or none of them is installed.
  if (opened.failures.length === 0) {
    if (custom) {
      problems.push(`Couldn't find ${custom.command}`)
    } else if (prefer === undefined) {
      problems.push(installHint('tBand', platform))
    } else {
      problems.push(
        unavailablePlayer(prefer, {
          appName: 'tBand',
          players: known,
          available,
          platform,
        }) ?? installHint('tBand', platform)
      )
    }
  }

  return { output: silentOutput(renderer), problems }
}
