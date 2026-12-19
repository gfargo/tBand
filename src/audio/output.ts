import {
  openOutput as openAppOutput,
  type AppOutput,
  type OpenOutputOptions as AppOutputOptions,
} from '@gfargo/tsoundkit/output'
import type { Renderer } from '@gfargo/tsoundkit/stream'

export {
  AppOutput,
  outputNameProblem,
  outputNameReason,
  outputNames,
} from '@gfargo/tsoundkit/output'

export const SAMPLE_RATE = 44_100
export const CHANNELS = 2

/**
Where the sound goes, as the band sees it.
*/
export type AudioOutput = Pick<
  AppOutput,
  | 'kind'
  | 'name'
  | 'latency'
  | 'onProblem'
  | 'onNotice'
  | 'heardFrame'
  | 'playFrame'
  | 'close'
> &
  Partial<Pick<AppOutput, 'sound'>>

export type OpenOutputOptions = Omit<
  AppOutputOptions,
  'appName' | 'sampleRate' | 'channels' | 'limiter' | 'files'
>

/**
Find the best way to make sound here: the first stream player that is
installed and starts, else silence. A player that stops later hands the
sound to the next, so loops, the metronome and the playhead never miss a
beat.
*/
export const openOutput = async (
  renderer: Renderer,
  options: OpenOutputOptions = {}
) =>
  openAppOutput(renderer, {
    ...options,
    appName: 'tBand',
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
    // The engine limits its own output: it bounces songs offline too.
    limiter: false,
  })
