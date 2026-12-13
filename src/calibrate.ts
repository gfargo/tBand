import {
  calibrationClicks,
  measureLatency,
  type LatencyMeasurement,
} from '@gfargo/tsoundkit/calibrate'

/**
The clock a latency check runs on: clicks are sent and taps are read on it.
*/
export type CalibrationClock = {
  /**
  Seconds: the time the sound being sent to the player now was due, before
  the player's own delay. A tap's time on this clock, less its click's, is
  how late the player plays.
  */
  now(): number
  /**
  Send a click to the player at `time` seconds on the same clock.
  */
  click(time: number, accent: boolean): void
}

export const CALIBRATION_TEMPO = 90
export const CALIBRATION_BEATS_PER_BAR = 4
/**
One bar to find the beat, then three that count: short enough to finish
in about ten seconds, with more taps than a measurement needs.
*/
export const CALIBRATION_LEAD_IN = 4
export const CALIBRATION_BEATS = 12

/**
Time after the last click for its tap to come in, in seconds.
*/
const TAIL = 0.6

/**
One latency check: four bars of clicks, the taps that came back, and the
latency they give.
*/
export class Calibration {
  readonly clicks: readonly number[]
  readonly counted: readonly number[]
  private readonly taps: number[] = []
  /**
  Taps count from a quarter beat before the first click that counts.
  */
  private readonly countFrom: number

  constructor(
    private readonly clock: CalibrationClock,
    {
      startIn = 1,
      tempo = CALIBRATION_TEMPO,
    }: { startIn?: number; tempo?: number } = {}
  ) {
    const { all, counted } = calibrationClicks(clock.now() + startIn, {
      tempo,
      leadIn: CALIBRATION_LEAD_IN,
      beats: CALIBRATION_BEATS,
    })
    this.clicks = all
    this.counted = counted
    this.countFrom = counted[0]! - 60 / tempo / 4
    for (const [index, time] of all.entries()) {
      clock.click(time, index % CALIBRATION_BEATS_PER_BAR === 0)
    }
  }

  /**
  A tap on the key. Taps in the count-in, before the first click that
  counts, are left out, as they are from the measurement.
  */
  tap(): void {
    const now = this.clock.now()
    if (now >= this.countFrom && !this.done) {
      this.taps.push(now)
    }
  }

  /**
  Taps that count so far.
  */
  get tapCount(): number {
    return this.taps.length
  }

  /**
  Clicks sent so far, lead-in included.
  */
  get played(): number {
    const now = this.clock.now()
    return this.clicks.filter((time) => time <= now).length
  }

  /**
  Whether the clicks are over and the last tap has had time to come in.
  */
  get done(): boolean {
    return this.clock.now() >= this.clicks.at(-1)! + TAIL
  }

  result(): LatencyMeasurement {
    return measureLatency(this.counted, this.taps)
  }
}

/**
The latency in words, for the screen and the settings file's reader.
*/
export const describeLatency = (latency: number): string =>
  `${Math.round(latency * 1000)} ms`
