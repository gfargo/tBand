import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test, { type ExecutionContext } from 'ava'
import {
  failureReason,
  processSink,
  StreamOutput,
  superviseStreamPlayers,
  type Renderer,
} from '../audio/output.js'
import type { StreamPlayer } from '../audio/players.js'

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-players-'))

/**
Fake players, run with node: they read raw audio on stdin like the real
ones, then quit, stop reading or fail as told.
*/
const scripts = {
  // Reads, counting bytes into a file, and quits after argv[3] ms. The count
  // is written to a temporary file and renamed into place, so the test never
  // reads the file while it is empty halfway through a write.
  reader: `
    import fs from 'node:fs'
    let bytes = 0
    process.stdin.on('data', (chunk) => {
      bytes += chunk.length
      fs.writeFileSync(process.argv[2] + '.tmp', String(bytes))
      fs.renameSync(process.argv[2] + '.tmp', process.argv[2])
    })
    const ms = Number(process.argv[3])
    if (ms > 0) setTimeout(() => process.exit(0), ms)
  `,
  // The first time, reads and quits after argv[3] ms; after that it fails
  // to start (marker file argv[2]).
  once: `
    import fs from 'node:fs'
    if (fs.existsSync(process.argv[2])) process.exit(1)
    fs.writeFileSync(process.argv[2], '')
    process.stdin.resume()
    setTimeout(() => process.exit(0), Number(process.argv[3]))
  `,
  // The first time, never reads, so its pipe fills up; after that it fails
  // to start (marker file argv[2]).
  stuck: `
    import fs from 'node:fs'
    if (fs.existsSync(process.argv[2])) process.exit(1)
    fs.writeFileSync(process.argv[2], '')
    process.stdin.pause()
    setInterval(() => {}, 1000)
  `,
  // Prints setup noise and a real failure, then quits.
  fails: `
    console.error('ALSA lib conf.c:5180: Unknown error 524')
    console.error('Failed to open the audio device')
    process.exit(1)
  `,
}
for (const [name, source] of Object.entries(scripts)) {
  fs.writeFileSync(path.join(directory, `${name}.mjs`), source)
}

const marker = (name: string) => path.join(directory, `${name}.started`)

const fakePlayer = (
  name: string,
  script: keyof typeof scripts,
  ...arguments_: string[]
): StreamPlayer => ({
  name,
  command: process.execPath,
  args: () => [path.join(directory, `${script}.mjs`), ...arguments_],
  latency: 0.05,
})

class Engine implements Renderer {
  frame = 0
  render(frames: number): Float32Array {
    this.frame += frames
    return new Float32Array(frames * 2)
  }
}

const sleep = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
Wait until `done` is true or `ms` pass. The fake players are Node scripts,
and on a busy machine they take a while to start.
*/
const until = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms
  while (!done() && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(25)
  }
}

const bytesRead = (file: string) => {
  try {
    return Number(fs.readFileSync(file, 'utf8'))
  } catch {
    return 0
  }
}

/**
Start `first` streaming from a fresh engine, supervised with `candidates`.
*/
const start = (
  t: ExecutionContext,
  first: StreamPlayer,
  candidates: StreamPlayer[]
) => {
  const engine = new Engine()
  const child = spawn(first.command, first.args(44_100, 2), {
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  const output = new StreamOutput({
    name: first.name,
    sink: processSink(child),
    renderer: engine,
    startupSeconds: 1,
  })
  // A failed check ends the test early: close the output so no player is
  // left running.
  t.teardown(() => {
    output.close()
  })
  const problems: string[] = []
  const notices: string[] = []
  output.onProblem = (message) => {
    problems.push(message)
  }

  output.onNotice = (message) => {
    notices.push(message)
  }

  superviseStreamPlayers(output, first, child, {
    spawnProcess: spawn,
    settleMs: 150,
    candidates,
  })
  return { engine, output, problems, notices }
}

test('a player that quits hands the sound to the next one', async (t) => {
  const file = path.join(directory, 'next.count')
  const quitter = fakePlayer('first', 'once', marker('next'), '300')
  const { engine, output, problems, notices } = start(t, quitter, [
    quitter,
    fakePlayer('second', 'reader', file),
  ])
  await until(() => notices.length > 0 && bytesRead(file) > 0, 5000)
  t.is(output.name, 'second')
  t.deepEqual(notices, ['first stopped, so sound moved to second'])
  t.deepEqual(problems, [])
  t.true(bytesRead(file) > 0)
  const { frame } = engine
  await sleep(100)
  t.true(engine.frame > frame)
  output.close()
})

test('the same player is started again first', async (t) => {
  const file = path.join(directory, 'again.count')
  const sox = fakePlayer('sox', 'reader', file, '500')
  const { output, notices } = start(t, sox, [
    sox,
    fakePlayer('ffplay', 'reader'),
  ])
  await until(() => notices.length > 0 && bytesRead(file) > 0, 5000)
  t.is(output.name, 'sox')
  t.deepEqual(notices, ['sox stopped, so it was started again'])
  t.true(bytesRead(file) > 0)
  output.close()
})

test('a player that stops reading is replaced', async (t) => {
  const file = path.join(directory, 'stuck.count')
  const stuck = fakePlayer('stuck', 'stuck', marker('stuck'))
  const { output, notices } = start(t, stuck, [
    stuck,
    fakePlayer('reader', 'reader', file),
  ])
  await until(() => notices.length > 0 && bytesRead(file) > 0, 8000)
  t.is(output.name, 'reader')
  t.deepEqual(notices, ['stuck stopped, so sound moved to reader'])
  t.true(bytesRead(file) > 0)
  output.close()
})

test('when no player starts, the engine keeps time with no sound', async (t) => {
  const ffplay = fakePlayer('ffplay', 'once', marker('none'), '300')
  const { engine, output, problems, notices } = start(t, ffplay, [
    ffplay,
    fakePlayer('sox', 'fails'),
  ])
  await until(() => problems.length > 0, 5000)
  t.deepEqual(notices, [])
  t.deepEqual(problems, [
    "ffplay stopped and no other player started, so there's no sound",
  ])
  t.is(output.name, 'ffplay')
  const { frame } = engine
  await sleep(100)
  t.true(engine.frame > frame)
  output.close()
})

test('a player that keeps quitting is given up on', async (t) => {
  const keepsQuitting = fakePlayer('pacat', 'reader', '/dev/null', '250')
  const { engine, output, problems, notices } = start(t, keepsQuitting, [
    keepsQuitting,
  ])
  await until(() => problems.length > 0, 8000)
  t.is(notices.length, 3)
  t.deepEqual(problems, [
    "pacat keeps stopping, so there's no sound. Restart tBand to try again.",
  ])
  const { frame } = engine
  await sleep(100)
  t.true(engine.frame > frame)
  output.close()
})

test('closing the output starts no other player', async (t) => {
  const file = path.join(directory, 'closed.count')
  const { output, notices, problems } = start(
    t,
    fakePlayer('first', 'reader', '/dev/null'),
    [fakePlayer('second', 'reader', file)]
  )
  await sleep(200)
  output.close()
  await sleep(500)
  t.deepEqual(notices, [])
  t.deepEqual(problems, [])
  t.is(bytesRead(file), 0)
})

test('the reason a player failed is its last error line', (t) => {
  t.is(
    failureReason(
      'ALSA lib conf.c:5180: Unknown error 524\nFailed to open the audio device\n',
      1
    ),
    'Failed to open the audio device'
  )
  t.is(failureReason('', 1), 'quit with code 1')
})
