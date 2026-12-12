import test from 'ava'
import {
  ffplayProgress,
  soxProgress,
  streamPlayers,
} from '@gfargo/tsoundkit/players'
import {
  openOutput,
  outputNameProblem,
  PLAY_HEADROOM,
  READ_HEADROOM,
  STARTUP_SECONDS,
  StreamOutput,
  STUCK_AFTER,
  type Renderer,
  type Sink,
  type Timers,
} from '../audio/output.js'

const RATE = 1000
const LEAD = 0.04

/**
An engine that plays a full-scale frame wherever a note was started.
*/
class FakeRenderer implements Renderer {
  frame = 0
  private readonly starts: number[] = []

  noteNow(): void {
    this.starts.push(this.frame)
  }

  render(frames: number): Float32Array {
    const out = new Float32Array(frames * 2)
    for (const start of this.starts) {
      const index = start - this.frame
      if (index < 0 || index >= frames) {
        continue
      }

      out[index * 2] = 1
      out[index * 2 + 1] = 1
    }

    this.frame += frames
    return out
  }
}

const streamOutput = (startFrame = 0) => {
  let time = 0
  const repeating = new Set<() => void>()
  const timers: Timers = {
    repeat(callback) {
      repeating.add(callback)
      return callback
    },
    clearRepeat(handle) {
      repeating.delete(handle as () => void)
    },
  }
  const chunks: Uint8Array[] = []
  const sink: Sink = {
    write(chunk) {
      chunks.push(chunk)
      return true
    },
    onDrain() {
      // Never full.
    },
    close() {
      // Nothing to close.
    },
  }
  const renderer = new FakeRenderer()
  renderer.frame = startFrame
  const output = new StreamOutput({
    name: 'test',
    sink,
    renderer,
    clock: () => time,
    timers,
    sampleRate: RATE,
    lead: LEAD,
    sinkLatency: 0,
  })
  const frames = () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4
  const advance = (seconds: number) => {
    const end = time + seconds
    while (time < end - 1e-9) {
      time = Math.min(end, time + 0.005)
      for (const callback of repeating) {
        callback()
      }
    }
  }

  /**
  The stream frame (counted from the player's start) of the first note.
  */
  const firstNote = () => {
    let offset = 0
    for (const chunk of chunks) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length)
      for (let index = 0; index < chunk.length; index += 4) {
        if (view.getInt16(index, true) !== 0) {
          return offset + index / 4
        }
      }

      offset += chunk.length / 4
    }

    return undefined
  }

  /**
  Let time pass between two pumps, as a key press does.
  */
  const pass = (seconds: number) => {
    time += seconds
  }

  return { output, renderer, frames, advance, pass, firstNote }
}

test('a player that starts reading late does not leave every note late', (t) => {
  const { output, renderer, frames, advance, firstNote } = streamOutput()
  // A second of audio goes out, but the player has only read a fifth of it.
  advance(1)
  output.syncToPlayer({ readSeconds: 0.2 })
  // Nothing more goes out until the player has caught up.
  const written = frames()
  advance(0.5)
  t.is(frames(), written)
  advance(0.5)
  // A note played now is at most the lead and the headroom past what the
  // player has read, not the whole backlog.
  output.syncToPlayer({ readSeconds: 1.2 })
  renderer.noteNow()
  advance(0.2)
  const ahead = firstNote()! / RATE - 1.2
  t.true(ahead >= 0, `${ahead}`)
  t.true(ahead <= READ_HEADROOM + LEAD + 0.006, `${ahead}`)
})

test('the player counts from where the engine was when it started', (t) => {
  // An earlier player failed after the engine had already run two seconds.
  const { output, frames, advance } = streamOutput(2 * RATE)
  advance(1)
  const written = frames()
  output.syncToPlayer({ readSeconds: 0.2 })
  advance(0.5)
  t.is(frames(), written)
  output.syncToPlayer({ readSeconds: 0.9 })
  advance(0.1)
  t.true(frames() > written)
  t.true(frames() / RATE <= 0.9 + READ_HEADROOM + LEAD + 0.15)
})

test('small differences from the player leave the clock alone', (t) => {
  const { output, frames, advance } = streamOutput()
  advance(1)
  // In step: the stream is the lead and the headroom past the player.
  const inStep = frames() / RATE - LEAD - READ_HEADROOM
  output.syncToPlayer({ readSeconds: inStep - 0.04 })
  output.syncToPlayer({ readSeconds: inStep + 0.01 })
  const before = output.heardFrame()
  // A player short of audio is caught up at once, a real pile-up drained.
  output.syncToPlayer({ readSeconds: inStep + 0.05 })
  t.true(Math.abs(output.heardFrame() - before - 0.05 * RATE) <= 1)
  output.syncToPlayer({ readSeconds: inStep - 0.2 })
  t.true(Math.abs(output.heardFrame() - before + 0.2 * RATE) <= 1)
})

test('a player that reports what it is playing gets headroom past it', (t) => {
  const { output, frames, advance } = streamOutput()
  advance(1)
  // The player is 0.5 s in, with half a second queued up behind it.
  output.syncToPlayer({ playingSeconds: 0.5 })
  t.true(Math.abs(output.heardFrame() - (0.5 + PLAY_HEADROOM) * RATE) <= 1)
  const written = frames()
  advance(0.3)
  t.is(frames(), written)
  advance(0.2)
  t.true(frames() > written)
})

test('a player with an empty queue gets the next lead of audio at once', (t) => {
  const { output, renderer, advance } = streamOutput()
  advance(1)
  output.syncToPlayer({ queuedBytes: 0 })
  t.true(Math.abs(output.heardFrame() - renderer.frame) <= 1)
  output.syncToPlayer({ queuedBytes: RATE * 4 * 0.5 })
  t.true(Math.abs(output.heardFrame() - (renderer.frame - 0.5 * RATE)) <= 1)
})

test('reads the progress SoX and ffplay print', (t) => {
  t.deepEqual(
    soxProgress(
      'In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k [      |      ]        Clip:0    '
    ),
    { readSeconds: 1.23 }
  )
  t.deepEqual(soxProgress('In:0.00% 01:02:03.50 [00:00:00.00] Out:0'), {
    readSeconds: 3723.5,
  })
  t.is(soxProgress('  Encoding: Signed PCM'), undefined)
  t.is(soxProgress('play FAIL sox: no default audio device'), undefined)
  t.deepEqual(
    ffplayProgress(
      '   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0   '
    ),
    { playingSeconds: 1.23 }
  )
  t.deepEqual(
    ffplayProgress(
      '    nan M-A:    nan fd=   0 aq=    0KB vq=    0KB sq=    0B f=0/0'
    ),
    { queuedBytes: 0 }
  )
  t.is(ffplayProgress('pipe:: Invalid data found'), undefined)
  // Both players are asked to report progress, or there'd be none to read.
  const [sox, ffplay] = streamPlayers('darwin')
  t.true(sox?.args(44_100, 2).includes('-S'))
  t.false(sox?.args(44_100, 2).includes('-q'))
  t.true(ffplay?.args(44_100, 2).includes('-stats'))
})

test('the engine keeps time after the player quits with its pipe full', (t) => {
  let time = 0
  const timers: Timers = {
    repeat: (callback) => callback,
    clearRepeat() {
      // Nothing to clear.
    },
  }
  let writes = 0
  const sink: Sink = {
    write() {
      writes++
      // The pipe is full and the player never reads again.
      return false
    },
    onDrain() {
      // Never drains: the player is gone.
    },
    close() {
      // Nothing to close.
    },
  }
  const renderer = new FakeRenderer()
  const output = new StreamOutput({
    name: 'test',
    sink,
    renderer,
    clock: () => time,
    timers,
    sampleRate: RATE,
    lead: LEAD,
    sinkLatency: 0,
  })
  time = 0.1
  output.pump()
  const stuck = renderer.frame
  t.is(stuck, LEAD * RATE)
  output.playerStopped()
  time = 0.2
  output.pump()
  t.true(renderer.frame > stuck)
  t.is(writes, 1)
})

const stuckSetup = () => {
  let time = 0
  let taking = false
  let drain: (() => void) | undefined
  const timers: Timers = {
    repeat: (callback) => callback,
    clearRepeat() {
      // Nothing to clear.
    },
  }
  const output = new StreamOutput({
    name: 'test',
    sink: {
      write: () => taking,
      onDrain(callback) {
        drain = callback
      },
      close() {
        // Nothing to close.
      },
    },
    renderer: new FakeRenderer(),
    clock: () => time,
    timers,
    sampleRate: RATE,
    lead: LEAD,
    sinkLatency: 0,
  })
  let stuck = 0
  output.onStuck = () => {
    stuck++
  }

  return {
    output,
    run(seconds: number, each?: () => void) {
      for (let step = 0; step < Math.round(seconds / 0.05); step++) {
        each?.()
        time += 0.05
        output.pump()
      }
    },
    startTaking() {
      taking = true
      drain?.()
    },
    stopTaking() {
      taking = false
    },
    stuck: () => stuck,
  }
}

test('a player that never starts reading is reported stuck once', (t) => {
  const { run, stuck } = stuckSetup()
  run(STARTUP_SECONDS - 0.5)
  t.is(stuck(), 0)
  run(2)
  t.is(stuck(), 1)
})

test('a player slow to open its sound device is given time', (t) => {
  // SoX on macOS can take a few seconds before it reads anything.
  const { run, startTaking, stuck } = stuckSetup()
  run(3)
  startTaking()
  run(5)
  t.is(stuck(), 0)
})

test('a player that stops taking audio after playing is stuck soon', (t) => {
  const { run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  run(STUCK_AFTER - 0.2)
  t.is(stuck(), 0)
  run(0.5)
  t.is(stuck(), 1)
})

test('a player that still reports progress is not stuck', (t) => {
  const { output, run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  let read = 1
  run(4, () => {
    read += 0.05
    output.syncToPlayer({ readSeconds: read })
  })
  t.is(stuck(), 0)
})

test('a new player takes over the stream and counts from where it starts', (t) => {
  let time = 0
  const timers: Timers = {
    repeat: (callback) => callback,
    clearRepeat() {
      // Nothing to clear.
    },
  }
  let oldDrain: (() => void) | undefined
  const oldSink: Sink = {
    write: () => false,
    onDrain(callback) {
      oldDrain = callback
    },
    close() {
      // Nothing to close.
    },
  }
  const written: Uint8Array[] = []
  const newSink: Sink = {
    write(chunk) {
      written.push(chunk)
      return true
    },
    onDrain() {
      // Never full.
    },
    close() {
      // Nothing to close.
    },
  }
  const renderer = new FakeRenderer()
  const output = new StreamOutput({
    name: 'old',
    sink: oldSink,
    renderer,
    clock: () => time,
    timers,
    sampleRate: RATE,
    lead: LEAD,
    sinkLatency: 0,
  })
  time = 0.1
  output.pump()
  output.playerStopped()
  time = 1
  output.pump()
  output.replacePlayer(newSink, 'new')
  t.is(output.name, 'new')
  t.false(output.usesSink(oldSink))
  t.true(output.usesSink(newSink))
  // The old player's drain no longer moves anything.
  oldDrain?.()
  const before = renderer.frame
  // The new player has read nothing yet: it counts from the frame it
  // started at, not from the start of the engine.
  output.syncToPlayer({ readSeconds: 0 })
  time = 1.1
  output.pump()
  const expected = Math.floor(
    (before / RATE + READ_HEADROOM + 0.1 + LEAD) * RATE
  )
  t.true(Math.abs(renderer.frame - expected) <= 1)
  t.true(written.length > 0)
})

test('--output names are checked against the players tBand knows', (t) => {
  t.is(outputNameProblem(undefined, 'linux'), undefined)
  t.is(outputNameProblem('aplay', 'linux'), undefined)
  t.is(outputNameProblem('none', 'darwin'), undefined)
  t.is(
    outputNameProblem('bogus', 'linux'),
    '--output must be one of: pacat, aplay, sox, ffplay, none'
  )
  t.is(
    outputNameProblem('pacat', 'darwin'),
    '--output must be one of: sox, ffplay, none'
  )
})

test('a known player that is not installed names the ones that are', async (t) => {
  const renderer = new FakeRenderer()
  const { output, problems } = await openOutput(renderer, {
    prefer: 'pacat',
    platform: 'linux',
    isInstalled: (command) => command === 'ffplay',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["pacat isn't installed. Installed here: ffplay"])
  output.close()
})

test('a key played at any moment between renders sounds one lead later', (t) => {
  const { output, renderer, advance, pass } = streamOutput()
  advance(0.5)
  let now = 0.5
  const offsets: number[] = []
  for (const wait of [0, 0.0007, 0.0021, 0.0034, 0.0049]) {
    // A pump, then a key pressed some time before the next one.
    advance(0.005)
    pass(wait)
    now += 0.005 + wait
    const frame = output.playFrame()
    t.true(frame >= renderer.frame, 'never in audio already sent')
    offsets.push(frame - now * RATE)
  }

  t.true(
    offsets.every((offset) => Math.abs(offset - LEAD * RATE) <= 1),
    offsets.join(' ')
  )
})

test('closing mid-song fades the sound to silence instead of cutting it', (t) => {
  const rate = 44_100
  let frame = 0
  const tone: Renderer = {
    get frame() {
      return frame
    },
    render(frames) {
      const out = new Float32Array(frames * 2)
      for (let index = 0; index < frames; index++) {
        const value = 0.5 * Math.sin((2 * Math.PI * 440 * frame++) / rate)
        out[index * 2] = value
        out[index * 2 + 1] = value
      }

      return out
    },
  }
  const left: number[] = []
  const ends = { closed: false, finished: false }
  const sink: Sink = {
    write(chunk) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length)
      for (let index = 0; index < chunk.length; index += 4) {
        left.push(view.getInt16(index, true) / 32_768)
      }

      return true
    },
    onDrain() {
      // Never full.
    },
    close() {
      ends.closed = true
    },
    finish() {
      ends.finished = true
    },
  }
  let time = 0
  const output = new StreamOutput({
    name: 'test',
    sink,
    renderer: tone,
    clock: () => time,
    timers: {
      repeat: () => 0,
      clearRepeat() {
        // Nothing repeats.
      },
    },
    sampleRate: rate,
    lead: LEAD,
    sinkLatency: 0,
  })
  time = 0.2
  output.pump()
  output.close()
  t.true(ends.finished, 'the player is left to play the fade')
  t.false(ends.closed)
  let jump = 0
  for (let index = left.length - 1300; index < left.length; index++) {
    jump = Math.max(jump, Math.abs(left[index]! - left[index - 1]!))
  }

  // The tone moves at most about 0.03 a sample: nothing jumps further, and
  // the stream ends in silence.
  t.true(jump < 0.04, String(jump))
  t.true(Math.abs(left.at(-1)!) < 0.002, String(left.at(-1)))
})
