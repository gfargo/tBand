import test from 'ava'
import {
  ffplayProgress,
  soxProgress,
  streamPlayers,
} from '@gfargo/tsoundkit/players'
import {
  AudioStream,
  type Renderer,
  type Sink,
  type Timers,
} from '@gfargo/tsoundkit/stream'
import {
  openOutput,
  outputNameProblem,
  silentOutput,
  StreamOutput,
} from '../audio/output.js'

const RATE = 1000
const LEAD = 0.04

/**
An engine that plays silence.
*/
class FakeRenderer implements Renderer {
  frame = 0

  render(frames: number): Float32Array {
    this.frame += frames
    return new Float32Array(frames * 2)
  }
}

/**
Timers that run only when the test moves time on.
*/
const fakeTimers = () => {
  const repeating = new Set<() => void>()
  const timers: Timers = {
    set: (callback) => callback,
    clear() {
      // Nothing waits.
    },
    repeat(callback) {
      repeating.add(callback)
      return callback
    },
    clearRepeat(handle) {
      repeating.delete(handle as () => void)
    },
  }
  return {
    timers,
    tick() {
      for (const callback of repeating) {
        callback()
      }
    },
  }
}

const neverFull: Sink = {
  write: () => true,
  onDrain() {
    // Never full.
  },
  close() {
    // Nothing to close.
  },
}

/**
The output of tBand over a stream on a clock the test moves.
*/
const streamOutput = () => {
  let time = 0
  const { timers, tick } = fakeTimers()
  const renderer = new FakeRenderer()
  const output = new StreamOutput(
    new AudioStream({
      name: 'test',
      sink: neverFull,
      renderer,
      sampleRate: RATE,
      lead: LEAD,
      sinkLatency: 0,
      limiter: false,
      clock: () => time,
      timers,
    })
  )
  const advance = (seconds: number) => {
    const end = time + seconds
    while (time < end - 1e-9) {
      time = Math.min(end, time + 0.005)
      tick()
    }
  }

  /**
  Let time pass between two pumps, as a key press does.
  */
  const pass = (seconds: number) => {
    time += seconds
  }

  return { output, renderer, advance, pass }
}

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

test('a silent output keeps the engine on the clock', (t) => {
  let time = 0
  const { timers, tick } = fakeTimers()
  const renderer = new FakeRenderer()
  const output = silentOutput(renderer, { clock: () => time, timers })
  t.is(output.kind, 'silent')
  t.is(output.name, 'off')
  while (time < 0.5) {
    time += 0.005
    tick()
  }

  t.true(renderer.frame >= 0.5 * 44_100)
  t.true(Math.abs(output.heardFrame() - 0.5 * 44_100) <= 1)
  output.close()
})

test('a player that took over is news, and no sound at all is a problem', (t) => {
  const { output } = streamOutput()
  const notices: string[] = []
  const problems: string[] = []
  output.onNotice = (message) => {
    notices.push(message)
  }

  output.onProblem = (message) => {
    problems.push(message)
  }

  output.playerChanged('sox', 'pacat stopped, so sound moved to sox')
  t.deepEqual(notices, ['pacat stopped, so sound moved to sox'])
  t.deepEqual(problems, [])
  t.is(output.name, 'test')
  output.playerChanged(undefined, 'no sound')
  t.deepEqual(problems, ['no sound'])
  t.is(output.name, 'off')
  t.is(output.kind, 'stream')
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
  t.deepEqual(problems, ["pacat isn't installed. Installed here: ffplay."])
  output.close()
})

test('a known player when none is installed says what to install', async (t) => {
  const renderer = new FakeRenderer()
  const { output, problems } = await openOutput(renderer, {
    prefer: 'sox',
    platform: 'darwin',
    isInstalled: () => false,
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    "sox isn't installed. Install SoX (brew install sox) or FFmpeg to hear tBand.",
  ])
  output.close()
})

test('with no player installed, tBand says what to install', async (t) => {
  const renderer = new FakeRenderer()
  const { output, problems } = await openOutput(renderer, {
    platform: 'linux',
    isInstalled: () => false,
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    'Install pulseaudio-utils (pacat), alsa-utils (aplay), SoX or FFmpeg to hear tBand.',
  ])
  output.close()
})

test('a player tBand does not know here is named as such', async (t) => {
  const renderer = new FakeRenderer()
  const { output, problems } = await openOutput(renderer, {
    prefer: 'pacat',
    platform: 'darwin',
    isInstalled: () => true,
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    "pacat isn't a player tBand knows. Try sox, ffplay, none.",
  ])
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
  const stream = new AudioStream({
    name: 'test',
    sink,
    renderer: tone,
    clock: () => time,
    timers: fakeTimers().timers,
    sampleRate: rate,
    lead: LEAD,
    sinkLatency: 0,
    limiter: false,
  })
  const output = new StreamOutput(stream)
  time = 0.2
  stream.pump()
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
