import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  appsNews,
  retempo,
  syncWords,
  type SyncChange,
  type SyncGrid,
} from '@gfargo/tsoundkit/sync'
import type { AudioOutput } from '../audio/output.js'
import { Autosaver } from '../band/autosave.js'
import { Band } from '../band/band.js'
import { BandSync, type SyncPort } from '../band/sync.js'
import type { EngineEvent } from '../engine/engine.js'
import {
  loadSong,
  newSong,
  saveSong,
  type RecordedEvent,
} from '../song/song.js'
import { RATE } from './helpers.js'

/**
A clock the test moves by hand, shared by the link and the output.
*/
class Clock {
  time = 10
}

class FakeLink implements SyncPort {
  sentTempos: number[] = []
  closed = false
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor(
    private readonly clock: Clock,
    public grid: SyncGrid,
    public role: 'leader' | 'follower' = 'follower',
    public apps: string[] = ['tdrums', 'tband']
  ) {}

  get now(): number {
    return this.clock.time
  }

  setTempo(tempo: number): void {
    this.sentTempos.push(tempo)
    if (this.role !== 'leader') {
      return
    }

    // A leader changes the grid itself, and hears its own change back.
    this.grid = retempo(this.grid, tempo, this.now)
    this.emit({ grid: this.grid, reason: 'tempo', app: 'tband' })
  }

  onChange(listener: (change: SyncChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
  }

  /**
  Another app changes something.
  */
  emit(change: SyncChange): void {
    this.grid = change.grid
    for (const listener of this.listeners) {
      listener(change)
    }
  }
}

/**
An output like tSoundKit's stream: frame 0 is due at `startedAt`, rendered
`lead` ahead, and heard `renderDelay` frames and `sinkLatency` seconds after
it's due.
*/
class FakeOutput implements AudioOutput {
  readonly kind = 'stream'
  readonly name = 'fake'
  startedAt = 9.5
  readonly lead = 0.04
  readonly sinkLatency = 0.05
  readonly renderDelay = 64

  constructor(private readonly clock: Clock) {}

  get latency(): number {
    return this.lead + this.renderDelay / RATE + this.sinkLatency
  }

  heardFrame(): number {
    return Math.max(
      0,
      Math.round(
        (this.clock.time - this.startedAt - this.sinkLatency) * RATE -
          this.renderDelay
      )
    )
  }

  playFrame(): number {
    return Math.round((this.clock.time - this.startedAt + this.lead) * RATE)
  }

  /**
  When engine frame `frame` is heard, on the clock.
  */
  heardAt(frame: number): number {
    return this.startedAt + (frame + this.renderDelay) / RATE + this.sinkLatency
  }

  close(): void {}
}

type Setup = {
  band: Band
  link: FakeLink
  output: FakeOutput
  clock: Clock
  sync: BandSync
  /**
  Every event the engine was asked to play, with when it's heard.
  */
  played: Array<{ heard: number; event: EngineEvent }>
  /**
  Move the clock on, rendering as the stream would.
  */
  run: (seconds: number) => void
}

const setUp = (
  grid: Partial<SyncGrid> = {},
  role: 'leader' | 'follower' = 'follower',
  tempo = 96
): Setup => {
  const clock = new Clock()
  const link = new FakeLink(
    clock,
    { tempo: 120, beatsPerBar: 4, anchor: 3.3, ...grid },
    role,
    role === 'leader' ? ['tband'] : ['tdrums', 'tband']
  )
  const band = new Band(RATE, { ...newSong(), tempo })
  const output = new FakeOutput(clock)
  band.output = output
  const played: Setup['played'] = []
  const schedule = band.engine.schedule.bind(band.engine)
  band.engine.schedule = (frame, event) => {
    played.push({ heard: output.heardAt(frame), event })
    schedule(frame, event)
  }

  const render = () => {
    const wanted = Math.floor(
      (clock.time - output.startedAt + output.lead) * RATE
    )
    if (wanted > band.engine.frame) {
      band.engine.render(wanted - band.engine.frame)
    }
  }

  render()
  const sync = new BandSync(band, link).start()
  return {
    band,
    link,
    output,
    clock,
    sync,
    played,
    run(seconds) {
      const steps = Math.round(seconds / 0.005)
      for (let step = 0; step < steps; step++) {
        clock.time += 0.005
        render()
      }
    },
  }
}

const kick = (tick: number): RecordedEvent => ({
  tick,
  length: 0,
  velocity: 1,
  pad: 'kick',
  cycle: -1,
})

const hits = (setup: Setup): number[] =>
  setup.played
    .filter(({ event }) => event.type === 'hit')
    .map(({ heard }) => heard)

const FRAME = 1 / RATE

test('following takes the grid tempo, without sending it back', (t) => {
  const { band, link } = setUp({ tempo: 117.3 })
  t.is(band.song.tempo, 117.3)
  t.is(band.engine.tempo, 117.3)
  t.deepEqual(link.sentTempos, [])
})

test('leading keeps the song tempo', (t) => {
  const { band, link } = setUp({ tempo: 96 }, 'leader')
  t.is(band.song.tempo, 96)
  t.deepEqual(link.sentTempos, [])
})

test('play starts on the next grid bar, as heard through the output', (t) => {
  const setup = setUp()
  const { band, output } = setup
  band.looper.addLayer(0, [kick(0)], 384)
  band.playStop()
  t.true(band.looper.waiting(band.heard()))
  setup.run(5.5)
  const heard = hits(setup)
  // Bars every 2 seconds from 3.3; the next reachable one after 10 s.
  t.true(Math.abs(heard[0]! - 11.3) <= FRAME, `first hit at ${heard[0]}`)
  t.true(Math.abs(heard[1]! - 13.3) <= FRAME, `second hit at ${heard[1]}`)
  t.true(Math.abs(heard[2]! - 15.3) <= FRAME, `third hit at ${heard[2]}`)
  t.is(heard.length, 3)
  t.true(output.latency > 0.09)
})

test('waiting for the bar counts down the beats until the first downbeat', (t) => {
  const setup = setUp()
  const { band } = setup
  band.looper.addLayer(0, [kick(0)], 384)
  band.playStop()
  // The bar at 11.3 is 1.3 s away: 2.6 beats at 120 BPM.
  t.is(band.playWait(), 'starts on the next bar, in 3 beats')
  t.is(band.playWait(20), 'starts in 3 beats')
  setup.run(0.5)
  t.is(band.playWait(), 'starts on the next bar, in 2 beats')
  setup.run(0.5)
  t.is(band.playWait(), 'starts on the next bar, in 1 beat')
  t.is(band.playWait(4), 'in 1')
  t.deepEqual(hits(setup), [])
  // Heard on the bar: playing, so nothing waits.
  setup.run(0.35)
  t.is(band.playWait(), undefined)
  t.false(band.looper.waiting(band.heard()))
  t.true(Math.abs(hits(setup)[0]! - 11.3) <= FRAME)
})

test('play on its own time shows no wait, even through the output delay', (t) => {
  const setup = setUp()
  const { band } = setup
  setup.sync.close()
  band.looper.addLayer(0, [kick(0)], 384)
  band.playStop()
  t.true(band.looper.waiting(band.heard()))
  t.is(band.playWait(), undefined)
  setup.run(0.2)
  t.false(band.looper.waiting(band.heard()))
  t.is(band.playWait(), undefined)
})

test('a bar too close to make waits for the one after', (t) => {
  const setup = setUp()
  setup.band.looper.addLayer(0, [kick(0)], 384)
  // The bar at 11.3 is closer than the output latency.
  setup.run(1.25)
  setup.band.playStop()
  setup.run(3)
  t.true(Math.abs(hits(setup)[0]! - 13.3) <= FRAME)
})

test('recording from nothing starts the loop on a grid bar', (t) => {
  const setup = setUp()
  const { band, clock } = setup
  band.record()
  setup.run(1.6)
  // A note well into the bar from 11.3 (0.6 of a beat): the loop starts at
  // 11.3, not on the note.
  t.true(clock.time > 11.55 && clock.time < 11.65)
  band.keyDown('z')
  setup.run(0.1)
  band.keyUp('z')
  setup.run(2)
  band.record()
  t.is(band.song.loopTicks, 384)
  const first = band.song.tracks[0]!.layers[0]!.events[0]!
  t.true(first.tick >= 48 && first.tick <= 72, `tick ${first.tick}`)
})

test('a local tempo change goes to the other apps', (t) => {
  const { band, link } = setUp()
  band.setTempo(110)
  t.deepEqual(link.sentTempos, [110])
  band.setTempo(band.song.tempo + 5)
  t.deepEqual(link.sentTempos, [110, 115])
})

test('a leader hears its own change back without passing it on again', (t) => {
  const { band, link } = setUp({ tempo: 96 }, 'leader')
  band.setTempo(100)
  t.deepEqual(link.sentTempos, [100])
  t.is(band.song.tempo, 100)
  t.is(link.grid.tempo, 100)
})

test('opening a song with its own tempo passes it on', (t) => {
  const { band, link } = setUp()
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'x.json')
  saveSong({ ...newSong(), tempo: 88 }, file)
  band.load(file)
  t.deepEqual(link.sentTempos, [88])
  fs.rmSync(directory, { recursive: true })
})

test('a tempo from another app applies without going back, on the beat', (t) => {
  const setup = setUp()
  const { band, link, clock } = setup
  band.looper.addLayer(0, [kick(0), kick(96), kick(192), kick(288)], 384)
  band.playStop()
  setup.run(2.7)
  // TDrums speeds up a little after the beat at 12.8.
  const grid = retempo(link.grid, 132, clock.time)
  link.emit({ grid, reason: 'tempo', app: 'tdrums' })
  t.is(band.song.tempo, 132)
  t.is(band.engine.tempo, 132)
  t.deepEqual(link.sentTempos, [])
  t.regex(band.message ?? '', /tdrums set the tempo to 132/v)
  const from = clock.time + 0.3
  setup.run(4)
  const beat = 60 / 132
  const later = hits(setup).filter((time) => time > from)
  t.true(later.length >= 6)
  for (const time of later) {
    const beats = (time - grid.anchor) / beat
    t.true(
      Math.abs(beats - Math.round(beats)) * beat <= 2 * FRAME,
      `hit at ${time} is ${(beats - Math.round(beats)) * beat} s off the beat`
    )
  }
})

test('a tempo from another app is saved like any other', async (t) => {
  const { band, link, clock } = setUp()
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  band.file = path.join(directory, 'jam.json')
  const autosaver = new Autosaver(band, { delay: 10 })
  band.looper.addLayer(0, [kick(0)], 384)
  link.emit({
    grid: retempo(link.grid, 125, clock.time),
    reason: 'tempo',
    app: 'tpiano',
  })
  await new Promise((resolve) => {
    setTimeout(resolve, 50)
  })
  // The save from the timer is written in the background.
  await autosaver.settled()
  t.is(loadSong(band.file).tempo, 125)
  autosaver.stop()
  fs.rmSync(directory, { recursive: true })
})

test('a tempo past what tBand plays leaves its bars alone and says so', (t) => {
  const { band, link, clock, sync } = setUp()
  link.emit({
    grid: retempo(link.grid, 280, clock.time),
    reason: 'tempo',
    app: 'tdrums',
  })
  t.is(band.song.tempo, 240)
  t.false(sync.inTime)
  t.deepEqual(link.sentTempos, [])
  t.is(sync.nearestBar(band.engine.frame), undefined)
  t.regex(band.shownProblem() ?? '', /can't keep in time/v)
  t.is(sync.status(40), 'sync: out of time')

  link.emit({
    grid: retempo(link.grid, 120, clock.time),
    reason: 'tempo',
    app: 'tdrums',
  })
  t.true(sync.inTime)
  t.is(band.song.tempo, 120)
})

for (const nudge of [0.004, -0.004]) {
  test(`drift of ${nudge * 1000} ms is put right at the next bar, with no note lost or doubled`, (t) => {
    const setup = setUp()
    const { band, output } = setup
    // Two bars of eighth notes.
    const events = Array.from({ length: 16 }, (_, index) => kick(index * 48))
    band.looper.addLayer(0, events, 768)
    band.playStop()
    setup.run(2.5)
    // The player's clock moved: frames are now heard at another time.
    output.startedAt += nudge
    setup.run(6)
    const heard = hits(setup).filter((time) => time < 17.29)
    // From 11.3, every quarter of a beat (0.25 s) up to 17.3: 24 hits.
    t.is(heard.length, 24)
    // Only the hits between the nudge and the next bar line are off.
    for (const [index, time] of heard.entries()) {
      const due = 11.3 + index * 0.25
      const off = due > 13.25 ? Math.abs(time - due) : 0
      t.true(off <= FRAME, `hit ${index} at ${time}, due ${due}`)
    }
  })
}

test('a 2-bar loop sits on bar lines, not on its own start', (t) => {
  const setup = setUp()
  const { band, output } = setup
  band.looper.addLayer(0, [kick(0)], 768)
  band.playStop()
  setup.run(1.5)
  output.startedAt += 0.003
  setup.run(4)
  const heard = hits(setup)
  // The loop's start at 15.3 was moved at the bar line at 13.3.
  t.true(Math.abs(heard[1]! - 15.3) <= FRAME)
})

test('closing leaves the link and stops listening', (t) => {
  const { band, link, sync } = setUp()
  sync.close()
  t.true(link.closed)
  band.setTempo(130)
  t.deepEqual(link.sentTempos, [])
  t.is(band.looper.barClock, undefined)
})

test('the status says who leads, shorter when room is short', (t) => {
  const words = (shown: Parameters<typeof syncWords>[0]) =>
    syncWords(shown, { self: 'tband' })
  t.deepEqual(words({ role: 'leader', apps: ['tband'] }), [
    'sync: leading, no other apps yet',
    'sync: leading',
    'sync: lead',
  ])
  t.is(
    words({ role: 'leader', apps: ['tband', 'tdrums', 'tpiano'] })[0],
    'sync: leading (tdrums, tpiano)'
  )
  t.is(
    words({ role: 'follower', apps: ['tdrums', 'tband'] })[0],
    'sync: following tdrums'
  )
  // Two tBands: the other one shows.
  t.is(
    words({ role: 'leader', apps: ['tband', 'tband'] })[0],
    'sync: leading (tband)'
  )
  const { sync } = setUp()
  t.is(sync.status(40), 'sync: following tdrums')
  t.is(sync.status(16), 'sync: following')
  t.is(sync.status(12), 'sync: follow')
  t.is(sync.status(4), 'sync: follow')
})

test('out of time is a problem in the header, and stays', (t) => {
  const { link, clock, sync } = setUp()
  t.is(sync.part().problem, undefined)
  link.emit({
    grid: retempo(link.grid, 280, clock.time),
    reason: 'tempo',
    app: 'tdrums',
  })
  const part = sync.part()
  t.is(part.text, 'sync: out of time')
  t.is(part.short, 'sync: drift')
  t.true(part.problem)
})

test('news of apps joining and leaving', (t) => {
  t.is(
    appsNews(['tband'], ['tband', 'tdrums'], 'tband'),
    'tdrums joined in time'
  )
  t.is(appsNews(['tband', 'tdrums'], ['tband'], 'tband'), 'tdrums left')
  t.is(appsNews(['tband'], ['tband'], 'tband'), undefined)
  t.is(appsNews(['tband'], ['tband', 'tband'], 'tband'), 'tband joined in time')
})

test('another app joining shows in a message, and news waits for the one showing', async (t) => {
  const { band, link } = setUp({}, 'leader')
  band.messageTime = 300
  link.apps = ['tband', 'tpiano']
  link.emit({ grid: link.grid, reason: 'apps' })
  t.is(band.message, 'tpiano joined in time')
  link.role = 'leader'
  link.emit({ grid: link.grid, reason: 'leader' })
  // The news that came second doesn't replace the first.
  t.is(band.message, 'tpiano joined in time')
  await new Promise((resolve) => {
    setTimeout(resolve, 450)
  })
  t.regex(band.message ?? '', /leads now/v)
})

test('news shows at once when nothing else is up, and never replaces a word being read', (t) => {
  const { band } = setUp({}, 'leader')
  band.news('tpiano left')
  t.is(band.message, 'tpiano left')
  band.say('Saved', { stay: true })
  band.news('tdrums joined in time')
  t.is(band.message, 'Saved')
})
