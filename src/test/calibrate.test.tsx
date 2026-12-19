import test from 'ava'
import { render } from 'ink'
import React from 'react'
import type { LatencyMeasurement } from '@gfargo/tsoundkit/calibrate'
import {
  Calibration,
  CALIBRATION_BEATS,
  CALIBRATION_LEAD_IN,
  type CalibrationClock,
} from '../calibrate.js'
import { Engine } from '../engine/engine.js'
import { drumSounds } from '../sounds/drums.js'
import {
  Calibrate,
  problemLines,
  streamClock,
  type CalibrationOutcome,
} from '../ui/calibrate.js'
import type { StreamOutput } from '../audio/output.js'
import { Keys, Screen } from './terminal.js'

/**
A clock that moves only when told to, and keeps the clicks sent on it.
*/
class FakeClock implements CalibrationClock {
  time = 10
  readonly clicks: Array<{ time: number; accent: boolean }> = []

  now(): number {
    return this.time
  }

  click(time: number, accent: boolean): void {
    this.clicks.push({ time, accent })
  }
}

/**
Tap along: `late` seconds after each counted click.
*/
const tapAlong = (
  clock: FakeClock,
  check: Calibration,
  late: (index: number) => number
) => {
  for (const [index, click] of check.counted.entries()) {
    clock.time = click + late(index)
    check.tap()
  }

  clock.time = check.clicks.at(-1)! + 1
}

test('a check sends four bars of clicks, with the first beat of each accented', (t) => {
  const clock = new FakeClock()
  const check = new Calibration(clock)
  t.is(clock.clicks.length, CALIBRATION_LEAD_IN + CALIBRATION_BEATS)
  t.is(clock.clicks.length, 16)
  t.is(clock.clicks[0]!.time, 11)
  t.deepEqual(
    clock.clicks.map((click) => click.accent),
    Array.from({ length: 16 }, (_, index) => index % 4 === 0)
  )
  // 90 BPM: two thirds of a second apart, about eleven seconds in all.
  t.true(Math.abs(clock.clicks[1]!.time - 11 - 2 / 3) < 1e-9)
  t.is(check.counted.length, 12)
  t.false(check.done)
  t.is(check.played, 0)
  clock.time = 11.7
  t.is(check.played, 2)
})

test('taps a steady time after each click measure that time', (t) => {
  const clock = new FakeClock()
  const check = new Calibration(clock)
  tapAlong(clock, check, (index) => 0.07 + (index % 2 === 0 ? 0.004 : -0.004))
  t.true(check.done)
  const result = check.result()
  t.true(result.ok)
  const { latency, taps } = result as Extract<LatencyMeasurement, { ok: true }>
  t.true(Math.abs(latency - 0.07) <= 0.005)
  t.is(taps, 12)
})

test('too few taps say so instead of giving a number', (t) => {
  const clock = new FakeClock()
  const check = new Calibration(clock)
  for (const click of check.counted.slice(0, 3)) {
    clock.time = click + 0.05
    check.tap()
  }

  clock.time = check.clicks.at(-1)! + 1
  const result = check.result()
  t.false(result.ok)
  t.regex(
    (result as Extract<LatencyMeasurement, { ok: false }>).problem,
    /^Only 3 taps landed near a click/v
  )
})

test('taps in the count-in or after the check is over are not counted', (t) => {
  const clock = new FakeClock()
  const check = new Calibration(clock)
  clock.time = check.clicks[1]!
  check.tap()
  t.is(check.tapCount, 0)
  // A tap just ahead of the first click that counts is in time for it.
  clock.time = check.counted[0]! - 0.05
  check.tap()
  t.is(check.tapCount, 1)
  clock.time = check.clicks.at(-1)! + 5
  check.tap()
  t.is(check.tapCount, 1)
})

test('problems read as short lines', (t) => {
  t.deepEqual(
    problemLines('Only 0 taps landed near a click; tap along to at least 8'),
    ['No taps landed near a click.', 'Tap along to at least 8 clicks.']
  )
  t.deepEqual(
    problemLines(
      'The taps were too uneven to measure; try again, tapping on each click'
    ),
    [
      'The taps were too uneven to measure.',
      'Try again, tapping on each click.',
    ]
  )
})

test('a stream clock schedules each click on its frame', (t) => {
  const engine = new Engine([], 44_100, drumSounds)
  const output = { sentTime: () => 1.25 } as unknown as StreamOutput
  const clock = streamClock(engine, output)
  t.is(clock.now(), 1.25)
  clock.click(2, true)
  t.is(engine.pending, 1)
  engine.render(88_199)
  t.is(engine.pending, 1)
  engine.render(2)
  t.is(engine.pending, 0)
})

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
Wait until `done` holds, or a while at most: the screen redraws on its own
timer, which a busy machine can hold up.
*/
const until = async (done: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!done() && Date.now() < end) {
    // eslint-disable-next-line no-await-in-loop
    await wait(5)
  }
}

const showCalibrate = (
  props: Partial<React.ComponentProps<typeof Calibrate>> = {},
  columns = 80,
  rows = 24
) => {
  const screen = new Screen(columns, rows)
  const keys = new Keys()
  const outcomes: CalibrationOutcome[] = []
  const saved: number[] = []
  const app = render(
    <Calibrate
      start={undefined}
      file="/config/tband/settings.json"
      tick={5}
      save={(latency) => {
        saved.push(latency)
        return undefined
      }}
      onFinish={(outcome) => {
        outcomes.push(outcome)
      }}
      {...props}
    />,
    {
      stdout: screen as unknown as NodeJS.WriteStream,
      stdin: keys as unknown as NodeJS.ReadStream,
      stderr: screen as unknown as NodeJS.WriteStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    }
  )
  return { screen, keys, outcomes, saved, app }
}

test.serial(
  'the check screen counts taps and saves what it measured',
  async (t) => {
    const clock = new FakeClock()
    let check: Calibration | undefined
    const { screen, keys, outcomes, saved, app } = showCalibrate({
      start() {
        check = new Calibration(clock)
        return check
      },
    })
    await until(() => screen.last.includes('Taps: 0'))
    t.regex(screen.last, /Tap Space on each click you hear\./v)
    t.regex(screen.last, /The first bar counts you in; the next three count\./v)
    t.regex(screen.last, /○○○○ ○○○○ ○○○○ ○○○○ {2}count-in/v)
    t.regex(screen.last, /Taps: 0/v)
    for (const [index, click] of check!.counted.entries()) {
      clock.time = click + 0.06
      keys.press(' ')
      // eslint-disable-next-line no-await-in-loop
      await until(() => screen.last.includes(`Taps: ${index + 1}`))
    }

    t.regex(screen.last, /●●●● ●●●● ●●●● ●●●● {2}tap along/v)
    t.regex(screen.last, /Taps: 12/v)
    clock.time += 1
    await until(() => screen.last.includes('Your sound plays'))
    // A few more ticks of the screen's timer: it saves once, not on each.
    await wait(30)
    t.regex(screen.last, /Your sound plays 60 ms late\./v)
    t.regex(screen.last, /From 12 taps/v)
    t.regex(
      screen.last,
      /Saved as the latency in \/config\/tband\/settings\.json/v
    )
    t.deepEqual(saved, [0.06])
    keys.press('\r')
    await until(() => outcomes.length > 0)
    t.deepEqual(outcomes, [{ quit: false, latency: 0.06 }])
    app.unmount()
  }
)

test.serial(
  'a settings file that had to be copied first is said, with where the copy is',
  async (t) => {
    const clock = new FakeClock()
    let check: Calibration | undefined
    const { screen, keys, app } = showCalibrate({
      start() {
        check = new Calibration(clock)
        return check
      },
      save: () => ({
        note: 'It had a mistake in it, so the old one is kept as /c/settings.broken-20261218-093005.json',
      }),
    })
    await until(() => screen.last.includes('Taps: 0'))
    for (const [index, click] of check!.counted.entries()) {
      clock.time = click + 0.06
      keys.press(' ')
      // eslint-disable-next-line no-await-in-loop
      await until(() => screen.last.includes(`Taps: ${index + 1}`))
    }

    clock.time += 1
    await until(() => screen.last.includes('Your sound plays'))
    t.regex(
      screen.last,
      /Saved as the latency in \/config\/tband\/settings\.json/v
    )
    t.regex(
      screen.last,
      /It had a mistake in it, so the old one is kept as\s+\/c\/settings\.broken-20261218-093005\.json/v
    )
    app.unmount()
  }
)

test.serial('too few taps are said plainly, and R tries again', async (t) => {
  const clock = new FakeClock()
  let checks = 0
  let check: Calibration | undefined
  const { screen, keys, outcomes, saved, app } = showCalibrate({
    start() {
      checks++
      check = new Calibration(clock)
      return check
    },
  })
  await until(() => screen.last.includes('Taps: 0'))
  clock.time = check!.counted[0]! + 0.05
  keys.press(' ')
  await until(() => screen.last.includes('Taps: 1'))
  clock.time = check!.clicks.at(-1)! + 1
  await until(() => screen.last.includes('Nothing was saved'))
  t.regex(
    screen.last,
    /Only 1 tap landed near a click\.\n.*Tap along to at least 8 clicks\./v
  )
  t.regex(screen.last, /Nothing was saved\./v)
  t.regex(screen.last, /R tries again {2}Enter plays without it/v)
  t.deepEqual(saved, [])
  keys.press('r')
  await until(() => screen.last.includes('Taps: 0'))
  t.is(checks, 2)
  t.regex(screen.last, /Taps: 0/v)
  keys.press('\u{1B}')
  await until(() => outcomes.length > 0)
  t.deepEqual(outcomes, [{ quit: false }])
  app.unmount()
})

test.serial('with no sound output there is nothing to measure', async (t) => {
  const { screen, keys, outcomes, app } = showCalibrate({
    unavailable: 'Install SoX or FFmpeg to hear tBand.',
  })
  await wait(20)
  t.regex(
    screen.last,
    /There's no sound output to measure, so nothing was saved/v
  )
  t.regex(screen.last, /Install SoX or FFmpeg/v)
  keys.press('\u{3}')
  await wait(20)
  t.deepEqual(outcomes, [{ quit: true }])
  app.unmount()
})

test.serial(
  'the check screen fits the smallest window tBand plays in',
  async (t) => {
    const clock = new FakeClock()
    const { screen, app } = showCalibrate(
      { start: () => new Calibration(clock) },
      56,
      18
    )
    await wait(20)
    const lines = screen.last.split('\n')
    t.true(lines.length <= 18)
    t.true(lines.every((line) => [...line].length <= 56))
    app.unmount()
  }
)
