import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type ExecutionContext } from 'ava'
import type { Renderer } from '@gfargo/tsoundkit/stream'
import { soundState } from '../ui/app.js'
import { openOutput } from '../audio/output.js'

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-players-'))

/**
Fake players, small sh scripts: they read raw audio on stdin like the real
ones, then quit or fail as told. sh starts in milliseconds even on a busy
machine, so a player meant to fail quits well inside the settle time and
one meant to run is still running when it ends.
*/
const scripts = {
  // Reads into the file $1 (or nowhere), and quits after $2 seconds if given.
  reader: `
    out=\${1:-/dev/null}
    if [ -n "$2" ]; then (sleep "$2"; kill $$) & fi
    exec cat > "$out"
  `,
  // The first time, reads and quits after $2 seconds; after that it fails to
  // start (marker file $1).
  once: `
    [ -e "$1" ] && exit 1
    : > "$1"
    (sleep "$2"; kill $$) &
    exec cat > /dev/null
  `,
  // Prints setup noise and a real failure, then quits.
  fails: `
    echo 'ALSA lib conf.c:5180: Unknown error 524' >&2
    echo 'Failed to open the audio device' >&2
    exit 1
  `,
}
for (const [name, source] of Object.entries(scripts)) {
  fs.writeFileSync(path.join(directory, `${name}.sh`), source)
}

const marker = (name: string) => path.join(directory, `${name}.started`)

/**
A `--stream` command that runs one of the fake players with sh.
*/
const command = (script: keyof typeof scripts, ...arguments_: string[]) =>
  ['sh', path.join(directory, `${script}.sh`), ...arguments_]
    .map((word) => JSON.stringify(word))
    .join(' ')

/**
The name tBand gives a `--stream` player: its command's.
*/
const name = 'sh'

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
Wait until `done` is true or `ms` pass: on a busy machine the players take a
while to start.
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
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/**
Open tBand's output on a fake player, collecting what it says.
*/
const open = async (
  t: ExecutionContext,
  streamCommand: string,
  settleMs = 150,
  latency?: number
) => {
  const engine = new Engine()
  const { output, problems } = await openOutput(engine, {
    stream: streamCommand,
    settleMs,
    latency,
  })
  // A failed check ends the test early: close the output so no player is
  // left running.
  t.teardown(() => {
    output.close()
  })
  const told: string[] = []
  const notices: string[] = []
  output.onProblem = (message) => {
    told.push(message)
  }

  output.onNotice = (message) => {
    notices.push(message)
  }

  return { engine, output, problems, told, notices }
}

test('a player that stops is started again, and tBand says so', async (t) => {
  const file = path.join(directory, 'again.count')
  const { output, problems, told, notices } = await open(
    t,
    command('reader', file, '0.5')
  )
  t.is(output.kind, 'stream')
  t.is(output.name, name)
  t.deepEqual(problems, [])
  await until(() => notices.length > 0 && bytesRead(file) > 0, 5000)
  t.deepEqual(notices, [`${name} stopped (SIGTERM) and started again`])
  t.deepEqual(told, [])
  t.true(bytesRead(file) > 0)
  // A player that works shows nothing unusual in the header.
  t.deepEqual(soundState({ output }), { player: name })
  output.close()
})

test('--latency holds for a player that is started again', async (t) => {
  const file = path.join(directory, 'latency.count')
  const { output, notices } = await open(
    t,
    command('reader', file, '0.5'),
    150,
    0.25
  )
  const { latency } = output
  // The lead plus the override, not the 0.05 a --stream player gets.
  t.true(latency > 0.25 && latency < 0.3, String(latency))
  await until(() => notices.length > 0 && bytesRead(file) > 0, 5000)
  t.deepEqual(notices, [`${name} stopped (SIGTERM) and started again`])
  t.is(output.latency, latency)
  output.close()
})

test('when no player will start again, tBand says so and keeps time', async (t) => {
  const { engine, output, told, notices } = await open(
    t,
    command('once', marker('none'), '0.8')
  )
  await until(() => told.length > 0, 5000)
  t.deepEqual(notices, [])
  t.deepEqual(told, [
    `${name} stopped (SIGTERM) and no other player started, so there's no sound`,
  ])
  t.is(output.name, 'off')
  // The header says the player gave up, and which one it was.
  t.deepEqual(soundState({ output }), { failed: true, player: name })
  const { frame } = engine
  await sleep(100)
  t.true(engine.frame > frame)
  output.close()
})

test('a player that fails to start gives its reason, and tBand stays silent', async (t) => {
  // Far longer than sh takes to fail, however busy the machine.
  const { engine, output, problems } = await open(t, command('fails'), 3000)
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    `${name} didn't start: Failed to open the audio device`,
  ])
  // None started: the header says failed, not "no player".
  t.deepEqual(soundState({ output }), { failed: true })
  const { frame } = engine
  await sleep(100)
  t.true(engine.frame > frame)
})

test('a stream command that is not there is reported', async (t) => {
  const { output, problems } = await open(t, '/no/such/player -')
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["Couldn't find /no/such/player"])
})
