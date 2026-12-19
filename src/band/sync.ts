import type { HeaderPart } from '@gfargo/tsoundkit/header'
import { followSync, SyncFollower, type SyncPort } from '@gfargo/tsoundkit/sync'
import { BEATS_PER_BAR, MAX_TEMPO, MIN_TEMPO } from '../song/song.js'
import type { Band } from './band.js'

/**
The name tBand goes by among the other apps.
*/
export const SYNC_APP = 'tband'

export type { SyncPort } from '@gfargo/tsoundkit/sync'

/**
What a `SyncFollower` needs of the band: how it takes the tempo, lines its
bars up, and says what happened.
*/
export const followerOptions = (band: Band) => ({
  self: SYNC_APP,
  name: 'tBand',
  appTempo: () => band.song.tempo,
  setTempo(tempo: number) {
    band.setTempo(tempo, { remote: true })
  },
  range: { min: MIN_TEMPO, max: MAX_TEMPO },
  // A new grid, or the clocks measured again: line the bars up now.
  realign() {
    band.looper.realign()
  },
  say(message: string) {
    band.say(message)
  },
  news(message: string) {
    band.news(message)
  },
  problem(message: string) {
    band.problem(message, { id: 'sync' })
  },
  resolve() {
    band.resolve('sync')
  },
  changed() {
    band.changed()
  },
})

/**
Join the other apps for a band, and follow them: the band's sync, or the
notice to show when the link can't be made (tBand then plays on its own).
*/
export const joinBand = async (
  band: Band
): Promise<
  { sync: BandSync; notice?: undefined } | { sync?: undefined; notice: string }
> => {
  const { notice, follower } = await followSync({
    ...followerOptions(band),
    // Wired up first (BandSync starts it), so nothing is said too early.
    autoStart: false,
    tempo: band.song.tempo,
    beatsPerBar: BEATS_PER_BAR,
  })
  return follower === undefined
    ? { notice }
    : { sync: new BandSync(band, follower).start() }
}

/**
Seconds of lead on top of the output latency when starting on the next bar:
time to get the first notes rendered.
*/
const START_LEAD = 0.05

/**
Keeps the band in time with tPiano, tDrums, tBass or another tBand
(`--sync`): its bars start on the shared grid's bars, and a tempo change on
either side reaches the other. The tempo, the news and the wording are the
shared `SyncFollower`'s, the same in every app.

Grid times are seconds on the link's clock. The band counts engine frames,
heard a little after they're rendered, so times go through the frame the
player is hearing now: what's heard lines up, whatever the output latency.
*/
export class BandSync {
  readonly follower: SyncFollower

  /**
  A link to join, or a follower already on one.
  */
  constructor(
    private readonly band: Band,
    link: SyncPort | SyncFollower
  ) {
    this.follower =
      link instanceof SyncFollower
        ? link
        : new SyncFollower(link, {
            ...followerOptions(band),
            autoStart: false,
          })
    band.onTempo = (tempo) => {
      this.follower.tempoChanged(tempo)
    }

    band.looper.barClock = {
      nextBar: () => this.nextBar(),
      nearestBar: (frame) => this.nearestBar(frame),
    }
  }

  /**
  Start following once the band is wired to it. Does nothing when it has
  started already.
  */
  start(): this {
    this.follower.start()
    return this
  }

  get link(): SyncPort {
    return this.follower.link
  }

  /**
  Whether tBand can play at the grid's tempo: one past its 40-240 BPM can't
  be matched, so its bars stay where they are until the tempo comes back.
  */
  get inTime(): boolean {
    return this.follower.inTime
  }

  /**
  The engine frame heard at `time` on the link's clock.
  */
  frameAt(time: number): number {
    return this.band.heard() + (time - this.link.now) * this.band.sampleRate
  }

  /**
  When engine frame `frame` is heard, on the link's clock.
  */
  timeOf(frame: number): number {
    return this.link.now + (frame - this.band.heard()) / this.band.sampleRate
  }

  /**
  The first grid bar that can still be heard on time.
  */
  nextBar(): number {
    const lead = (this.band.output?.latency ?? 0) + START_LEAD
    return this.frameAt(this.follower.nextBar(lead))
  }

  /**
  The grid bar nearest the time `frame` is heard (the nearest beat when the
  grid's bars aren't four beats long), or undefined when the tempo can't
  match.
  */
  nearestBar(frame: number): number | undefined {
    if (!this.inTime) {
      return undefined
    }

    return this.frameAt(
      this.follower.nearestLine(this.timeOf(frame), BEATS_PER_BAR)
    )
  }

  /**
  For the header: who's leading, as long as fits in `room`, and never
  shorter than the shortest.
  */
  status(room: number): string {
    return this.follower.status(room)
  }

  /**
  The header part: it shortens after the scale has, and drops only when
  even that doesn't fit. Out of time is a problem, drawn in the error colour
  and never dropped.
  */
  part(): HeaderPart {
    return this.follower.part({ drop: SYNC_DROP, shorten: SYNC_SHORTEN })
  }

  close(): void {
    this.band.onTempo = undefined
    this.band.looper.barClock = undefined
    this.follower.close()
  }
}

/**
Where the sync part shortens and drops in the header, among the parts that
give way when room is short: after the scale shortens (5) and before the
grid (6) and the click (7) have gone, it takes its short text, and last it
goes.
*/
export const SYNC_SHORTEN = 4
export const SYNC_DROP = 3
