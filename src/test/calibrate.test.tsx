import fs from 'node:fs'
import path from 'node:path'
import test, { type ExecutionContext } from 'ava'
import React from 'react'
import {
  calibrationNotes,
  CalibrateScreen,
  LatencyCheck,
  saveLatency,
  type CalibrationOutcome,
  type LatencyCheckClock,
} from '@gfargo/tsoundkit/calibrate'
import { eventually, temporaryFolder } from '@gfargo/tsoundkit/testing'
import { renderSized } from '@gfargo/tsoundkit/testing/ink'
import { Engine } from '../engine/engine.js'
import { drumSounds } from '../sounds/drums.js'
import { RATE } from './helpers.js'

/**
A clock that moves only when told to, and keeps the clicks sent on it.
*/
class FakeClock implements LatencyCheckClock {
  time = 10
  readonly clicks: Array<{ time: number; accent: boolean }> = []

  now(): number {
    return this.time
  }

  click(time: number, accent: boolean): void {
    this.clicks.push({ time, accent })
  }
}

const readLatency = (file: string): unknown =>
  fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, 'utf8')) as { latency?: number })
        .latency
    : undefined

type Shown = ReturnType<typeof showCheck>

/**
The check screen, worded the way `--calibrate` words it, saving into a
settings file of its own.
*/
const showCheck = (
  t: ExecutionContext,
  {
    columns = 80,
    rows = 24,
    available = true,
  }: { columns?: number; rows?: number; available?: boolean } = {}
) => {
  const folder = temporaryFolder('tband-calibrate-', t)
  const file = path.join(folder, 'settings.json')
  const clock = new FakeClock()
  const outcomes: CalibrationOutcome[] = []
  const checks: LatencyCheck[] = []
  const app = renderSized(
    <CalibrateScreen
      app="tBand"
      goOn="plays"
      file={file}
      tick={5}
      start={
        available
          ? () => {
              const check = new LatencyCheck(clock)
              checks.push(check)
              return check
            }
          : undefined
      }
      problems={['Install SoX or FFmpeg to hear tBand.']}
      onFinish={(outcome) => {
        outcomes.push(outcome)
      }}
    />,
    columns,
    rows,
    { keyMs: 5, settleMs: 20 }
  )
  t.teardown(() => {
    app.unmount()
  })
  return { app, clock, outcomes, checks, file }
}

/**
Tap along: `late` seconds after each counted click, then let the check run
out.
*/
const tapAlong = async (shown: Shown, late = 0.06) => {
  const check = shown.checks.at(-1)!
  for (const click of check.counted) {
    shown.clock.time = click + late
    // eslint-disable-next-line no-await-in-loop
    await shown.app.press(' ')
  }

  shown.clock.time = check.clicks.at(-1)! + 1
  return eventually(() => shown.app.frame().includes('Your sound plays'))
}

test('the check is titled for tBand and tells the player how to skip it', async (t) => {
  const shown = showCheck(t)
  t.true(await eventually(() => shown.app.frame().includes('Taps: 0')))
  const frame = shown.app.frame()
  t.regex(frame, /tBand latency check/v)
  t.regex(frame, /Tap Space on each click you hear\./v)
  t.regex(frame, /Space taps {2}Esc skips {2}Ctrl\+C quits/v)
})

test('a check sends four bars of clicks, the first beat of each accented', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.clock.clicks.length > 0)
  t.is(shown.clock.clicks.length, 16)
  t.deepEqual(
    shown.clock.clicks.map((click) => click.accent),
    Array.from({ length: 16 }, (_, index) => index % 4 === 0)
  )
})

test('Enter saves what was measured, and says where', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  t.true(await tapAlong(shown))
  const frame = shown.app.frame()
  t.regex(frame, /Your sound plays 60 ms late\./v)
  t.regex(frame, /Enter saves it as the latency in/v)
  t.regex(frame, /Esc plays without saving it\./v)
  t.regex(frame, /Enter saves {2}Esc skips {2}R measures again/v)
  // Showing the measurement saves nothing: only Enter does.
  t.is(readLatency(shown.file), undefined)
  await shown.app.press('\r')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(shown.outcomes, [{ quit: false, latency: 0.06 }])
  t.is(readLatency(shown.file), 0.06)
})

test('Esc after a measurement goes on and saves nothing', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  t.true(await tapAlong(shown))
  await shown.app.press('\u{1B}')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(shown.outcomes, [{ quit: false }])
  t.is(readLatency(shown.file), undefined)
  t.false(fs.existsSync(shown.file))
})

test('Esc while the clicks play skips the check and saves nothing', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  await shown.app.press(' ')
  await shown.app.press('\u{1B}')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(shown.outcomes, [{ quit: false }])
  t.false(fs.existsSync(shown.file))
})

test('saving keeps the rest of the settings file', async (t) => {
  const shown = showCheck(t)
  fs.writeFileSync(shown.file, JSON.stringify({ output: 'sox', undo: 5 }))
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  t.true(await tapAlong(shown, 0.1))
  await shown.app.press('\r')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(JSON.parse(fs.readFileSync(shown.file, 'utf8')), {
    output: 'sox',
    undo: 5,
    latency: 0.1,
  })
})

test('too few taps are said plainly, nothing is saved, and R tries again', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  const check = shown.checks[0]!
  shown.clock.time = check.counted[0]! + 0.05
  await shown.app.press(' ')
  shown.clock.time = check.clicks.at(-1)! + 1
  t.true(
    await eventually(() => shown.app.frame().includes('Nothing was saved'))
  )
  t.regex(shown.app.frame(), /R tries again {2}Enter plays {2}Esc goes on/v)
  t.is(readLatency(shown.file), undefined)
  await shown.app.press('r')
  t.true(await eventually(() => shown.checks.length === 2))
  t.true(await eventually(() => shown.app.frame().includes('Taps: 0')))
})

test('Enter after too few taps goes on without a latency', async (t) => {
  const shown = showCheck(t)
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  shown.clock.time = shown.checks[0]!.clicks.at(-1)! + 1
  t.true(
    await eventually(() => shown.app.frame().includes('Nothing was saved'))
  )
  await shown.app.press('\r')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(shown.outcomes, [{ quit: false }])
  t.false(fs.existsSync(shown.file))
})

test('with no sound output there is nothing to measure, and Ctrl+C quits', async (t) => {
  const shown = showCheck(t, { available: false })
  t.true(
    await eventually(() =>
      shown.app
        .frame()
        .includes("There's no sound output to measure, so nothing was saved")
    )
  )
  t.regex(shown.app.frame(), /Install SoX or FFmpeg to hear tBand\./v)
  await shown.app.press('\u{3}')
  t.true(await eventually(() => shown.outcomes.length > 0))
  t.deepEqual(shown.outcomes, [{ quit: true }])
  t.false(fs.existsSync(shown.file))
})

test('the check fits the smallest window tBand plays in', async (t) => {
  const shown = showCheck(t, { columns: 56, rows: 18 })
  await eventually(() => shown.app.frame().includes('Taps: 0'))
  const lines = shown.app.lines()
  t.true(lines.length <= 18)
  t.true(lines.every((line) => [...line].length <= 56))
})

test('what the check saved is said once tBand has started', (t) => {
  t.deepEqual(calibrationNotes({ quit: false }, 'tBand'), [])
  t.deepEqual(calibrationNotes({ quit: false, latency: 0.06 }, 'tBand'), [])
  const notes = calibrationNotes(
    { quit: false, latency: 0.06, problem: 'It is read-only' },
    'tBand'
  )
  t.is(notes.length, 1)
  t.regex(notes[0]!, /read-only/v)
})

test('a latency is kept in the settings file for the next start', (t) => {
  const folder = temporaryFolder('tband-calibrate-', t)
  const file = path.join(folder, 'settings.json')
  t.is(saveLatency(file, 0.07), undefined)
  t.is(readLatency(file), 0.07)
})

test('the check clicks on tBand’s own engine, an accent on the first beat', (t) => {
  const engine = new Engine([], RATE, drumSounds, 90)
  engine.schedule(1000, { type: 'click', accent: true })
  engine.schedule(5000, { type: 'click', accent: false })
  t.is(engine.pending, 2)
  engine.render(2000)
  t.is(engine.pending, 1)
  engine.cancel()
  t.is(engine.pending, 0)
})
