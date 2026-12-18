import {
  barSeconds,
  joinSync,
  nextBarAt,
  type SyncChange,
  type SyncLink,
} from '@gfargo/tsoundkit/sync'
import { BEATS_PER_BAR } from '../song/song.js'
import type { Band } from './band.js'

/**
The name tBand goes by among the other apps.
*/
export const SYNC_APP = 'tband'

/**
What tBand uses of a link to the other apps: `SyncLink` from tSoundKit, or a
stand-in in the tests.
*/
export type SyncPort = Pick<
  SyncLink,
  'grid' | 'role' | 'apps' | 'now' | 'setTempo' | 'onChange' | 'close'
>

/**
Join the other apps with the song's tempo. Rejects if it can't link.
*/
export const joinOthers = async (tempo: number): Promise<SyncPort> =>
  joinSync({ app: SYNC_APP, tempo, beatsPerBar: BEATS_PER_BAR })

/**
Seconds of lead on top of the output latency when starting on the next bar:
time to get the first notes rendered.
*/
const START_LEAD = 0.05

/**
Keeps the band in time with tPiano, tDrums, tBass or another tBand
(`--sync`): its bars start on the shared grid's bars, and a tempo change on
either side reaches the other.

Grid times are seconds on the link's clock. The band counts engine frames,
heard a little after they're rendered, so times go through the frame the
player is hearing now: what's heard lines up, whatever the output latency.
*/
export class BandSync {
  /**
  Whether tBand can play at the grid's tempo: one past its 40-240 BPM can't
  be matched, so its bars stay where they are until the tempo comes back.
  */
  inTime = true
  private readonly stopListening: () => void
  private apps: string[]
  private outOfTime: string | undefined

  constructor(
    private readonly band: Band,
    readonly link: SyncPort
  ) {
    this.apps = [...link.apps]
    if (link.role === 'follower') {
      this.follow(link.grid.tempo)
    }

    band.onTempo = (tempo) => {
      link.setTempo(tempo)
    }

    band.looper.barClock = {
      nextBar: () => this.nextBar(),
      nearestBar: (frame) => this.nearestBar(frame),
    }
    this.stopListening = link.onChange((change) => {
      this.changed(change)
    })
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
    return this.frameAt(nextBarAt(this.link.grid, this.link.now, lead))
  }

  /**
  The grid bar nearest the time `frame` is heard (the nearest beat when the
  grid's bars aren't four beats long), or undefined when the tempo can't
  match.
  */
  nearestBar(frame: number): number | undefined {
    const { grid } = this.link
    if (!this.inTime) {
      return undefined
    }

    const unit =
      grid.beatsPerBar === BEATS_PER_BAR ? barSeconds(grid) : 60 / grid.tempo
    const time = this.timeOf(frame)
    const count = Math.round((time - grid.anchor) / unit)
    return this.frameAt(grid.anchor + count * unit)
  }

  /**
  For the header: who's leading, as long as fits in `room`, and never
  shorter than the shortest.
  */
  status(room: number): string {
    const choices = syncStatus(this.link, this.inTime)
    return choices.find((text) => text.length <= room) ?? choices.at(-1)!
  }

  close(): void {
    this.stopListening()
    this.band.onTempo = undefined
    this.band.looper.barClock = undefined
    this.link.close()
  }

  /**
  Take the grid's tempo without passing it back.
  */
  private follow(tempo: number): boolean {
    const before = this.band.song.tempo
    if (Math.abs(tempo - before) > 1e-6) {
      this.band.setTempo(tempo, { remote: true })
    }

    const wasInTime = this.inTime
    this.inTime = Math.abs(this.band.song.tempo - tempo) < 0.01
    if (wasInTime && !this.inTime) {
      this.outOfTime = `The others play at ${round(tempo)} BPM; tBand goes from 40 to 240, so it can't keep in time`
      this.band.say(this.outOfTime, { stay: true })
    } else if (!wasInTime && this.inTime) {
      if (this.band.message === this.outOfTime) {
        this.band.say(undefined)
      }

      this.outOfTime = undefined
    }

    return this.band.song.tempo !== before
  }

  private changed({ grid, reason, app }: SyncChange): void {
    const moved = this.follow(grid.tempo)
    // A new grid, or the clocks measured again: line the bars up now.
    this.band.looper.realign()
    if (reason === 'tempo' && moved && app !== undefined && this.inTime) {
      this.band.say(`${app} set the tempo to ${round(grid.tempo)}`)
    } else if (reason === 'leader') {
      this.band.say('The leader quit, so tBand leads now')
    } else if (reason === 'apps') {
      const news = appsNews(this.apps, this.link.apps)
      if (news !== undefined && this.band.message === undefined) {
        this.band.say(news)
      }
    }

    this.apps = [...this.link.apps]
    this.band.changed()
  }
}

const round = (tempo: number): number => Math.round(tempo * 10) / 10

/**
The other apps: every one linked but this one.
*/
const others = (apps: readonly string[]): string[] => {
  const rest = [...apps]
  const self = rest.indexOf(SYNC_APP)
  if (self !== -1) {
    rest.splice(self, 1)
  }

  return rest
}

/**
The sync status, longest first, for the header to pick what fits.
*/
export const syncStatus = (
  link: Pick<SyncPort, 'role' | 'apps'>,
  inTime = true
): string[] => {
  if (!inTime) {
    return ['sync: out of time', 'sync: drift']
  }

  if (link.role === 'leader') {
    const rest = others(link.apps)
    return rest.length === 0
      ? ['sync: leading', 'sync: lead']
      : [`sync: leading (${rest.join(', ')})`, 'sync: leading', 'sync: lead']
  }

  // The leader comes first in the list it shares.
  const leader = link.apps[0]
  return leader === undefined
    ? ['sync: following', 'sync: follow']
    : [`sync: following ${leader}`, 'sync: following', 'sync: follow']
}

/**
Who joined or left, from the lists before and after.
*/
export const appsNews = (
  before: readonly string[],
  after: readonly string[]
): string | undefined => {
  const left = [...before]
  const joined: string[] = []
  for (const app of after) {
    const index = left.indexOf(app)
    if (index === -1) {
      joined.push(app)
    } else {
      left.splice(index, 1)
    }
  }

  if (joined.length > 0) {
    return `${joined.join(', ')} joined in time`
  }

  if (left.length > 0) {
    return `${left.join(', ')} left`
  }

  return undefined
}
