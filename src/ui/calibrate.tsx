import { render, useApp, useInput } from 'ink'
import React, { useEffect, useReducer, useState } from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import type { LatencyMeasurement } from '@gfargo/tsoundkit/calibrate'
import {
  openOutput,
  SAMPLE_RATE,
  StreamOutput,
  type OpenOutputOptions,
} from '../audio/output.js'
import {
  Calibration,
  CALIBRATION_BEATS_PER_BAR,
  CALIBRATION_LEAD_IN,
  CALIBRATION_TEMPO,
  describeLatency,
  type CalibrationClock,
} from '../calibrate.js'
import { Engine } from '../engine/engine.js'
import { keepSettings } from '../settings.js'
import { drumSounds } from '../sounds/drums.js'
import { ink } from './theme.js'

/**
How a latency check ended: play on, with the measured latency when there
is one, or quit.
*/
export type CalibrationOutcome =
  { readonly quit: false; readonly latency?: number } | { readonly quit: true }

/**
How saving the latency went: a problem when it couldn't be saved, or a
note to show when it was.
*/
export type SaveOutcome = {
  readonly problem?: string
  readonly note?: string
}

export type CalibrateProps = {
  /**
  Start a check: clicks begin a moment later. Undefined when there's no
  sound output to measure.
  */
  readonly start: (() => Calibration) | undefined
  /**
  Why there's no sound output.
  */
  readonly unavailable?: string
  readonly file: string
  /**
  Save the latency. Returns why it couldn't be saved, if it couldn't, or a
  note to show beside it, such as where a broken file's copy went.
  */
  readonly save: (latency: number) => SaveOutcome | undefined
  readonly onFinish: (outcome: CalibrationOutcome) => void
  /**
  How often the screen redraws, in milliseconds.
  */
  readonly tick?: number
}

const clickDots = (check: Calibration): string => {
  const { played } = check
  const bars: string[] = []
  for (
    let start = 0;
    start < check.clicks.length;
    start += CALIBRATION_BEATS_PER_BAR
  ) {
    let bar = ''
    for (
      let index = start;
      index < start + CALIBRATION_BEATS_PER_BAR;
      index++
    ) {
      bar += index < played ? '●' : '○'
    }

    bars.push(bar)
  }

  return bars.join(' ')
}

/**
The measurement's problem as short lines: what went wrong, then what to do.
*/
export const problemLines = (problem: string): string[] =>
  problem
    .replace(/^Only 0 taps /v, 'No taps ')
    .replace(/^Only 1 taps /v, 'Only 1 tap ')
    .replace(/at least \d+$/v, (text) => `${text} clicks`)
    .split('; ')
    .map((line) => `${line[0]!.toUpperCase()}${line.slice(1)}.`)

/**
A short check of how late the sound output plays: four bars of clicks, the
first to find the beat, and a tap on Space for each click. The typical gap
is saved as the latency in the settings file.
*/
export function Calibrate({
  start,
  unavailable,
  file,
  save,
  onFinish,
  tick = 50,
}: CalibrateProps) {
  const { exit } = useApp()
  const [check, setCheck] = useState(() => start?.())
  const [finished, setFinished] = useState<
    | {
        readonly result: LatencyMeasurement
        readonly saved: SaveOutcome | undefined
      }
    | undefined
  >()
  const [, redraw] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    if (check === undefined || finished !== undefined) {
      return
    }

    const timer = setInterval(() => {
      if (!check.done) {
        redraw()
        return
      }

      // Once: another tick can come before the screen has moved on.
      clearInterval(timer)
      const result = check.result()
      setFinished({
        result,
        saved: result.ok ? save(result.latency) : undefined,
      })
    }, tick)
    return () => {
      clearInterval(timer)
    }
  }, [check, finished, save, tick])

  const finish = (outcome: CalibrationOutcome) => {
    onFinish(outcome)
    exit()
  }

  useInput((input, key) => {
    if (key.eventType === 'release') {
      return
    }

    if (input === 'c' && key.ctrl) {
      finish({ quit: true })
      return
    }

    const running = check !== undefined && finished === undefined
    if (running) {
      if (input === ' ' && key.eventType !== 'repeat') {
        check.tap()
        redraw()
      } else if (key.escape) {
        finish({ quit: false })
      }

      return
    }

    if (key.return || key.escape) {
      finish({
        quit: false,
        latency: finished?.result.ok ? finished.result.latency : undefined,
      })
    } else if (start !== undefined && input.toLowerCase() === 'r') {
      setFinished(undefined)
      setCheck(start())
    }
  })

  let body: React.ReactNode
  let keys: string
  if (check === undefined) {
    body = (
      <>
        <Text>
          There&apos;s no sound output to measure, so nothing was saved.
        </Text>
        {unavailable === undefined ? undefined : (
          <Text dimColor>{unavailable}</Text>
        )}
      </>
    )
    keys = 'Enter plays  Ctrl+C quits'
  } else if (finished === undefined) {
    body = (
      <>
        <Text>Tap Space on each click you hear.</Text>
        <Text>The first bar counts you in; the next three count.</Text>
        <Text> </Text>
        <Text>
          <Text color={ink('cyan')}>{clickDots(check)}</Text>
          <Text dimColor>
            {'  '}
            {check.played <= CALIBRATION_LEAD_IN ? 'count-in' : 'tap along'}
          </Text>
        </Text>
        <Text>Taps: {check.tapCount}</Text>
      </>
    )
    keys = 'Space taps  Esc skips  Ctrl+C quits'
  } else if (finished.result.ok) {
    const { latency, taps, spread } = finished.result
    body = (
      <>
        <Text bold>Your sound plays {describeLatency(latency)} late.</Text>
        <Text>
          From {taps} taps, most within {describeLatency(spread)} of each other.
        </Text>
        {finished.saved?.problem === undefined ? (
          <Text>Saved as the latency in {file}</Text>
        ) : (
          <Text color={ink('yellow')}>
            Couldn&apos;t save it: {finished.saved.problem}. tBand uses it until
            you quit.
          </Text>
        )}
        {finished.saved?.note === undefined ? undefined : (
          <Text color={ink('yellow')}>{finished.saved.note}</Text>
        )}
      </>
    )
    keys = 'Enter plays  R measures again  Ctrl+C quits'
  } else {
    body = (
      <>
        {problemLines(finished.result.problem).map((line, index) => (
          <Text key={line} bold={index === 0} color={ink('yellow')}>
            {line}
          </Text>
        ))}
        <Text>Nothing was saved.</Text>
      </>
    )
    keys = 'R tries again  Enter plays without it  Ctrl+C quits'
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text>
        <Text bold color={ink('cyan')}>
          tBand
        </Text>
        <Text> latency check</Text>
        <Text dimColor> {CALIBRATION_TEMPO} BPM</Text>
      </Text>
      <Text> </Text>
      {body}
      <Text> </Text>
      <Text dimColor>{keys}</Text>
    </Box>
  )
}

/**
The clock for a check on a stream output: clicks go into the engine at the
frame for their time, and taps read the time reaching the player.
*/
export const streamClock = (
  engine: Engine,
  output: StreamOutput
): CalibrationClock => ({
  now: () => output.sentTime(),
  click(time, accent) {
    engine.schedule(Math.round(time * SAMPLE_RATE), { type: 'click', accent })
  },
})

/**
Run a latency check before the main screen, on an output of its own that
plays only the clicks. Saves the latency to `file` when it measures one.
*/
export const calibrateLatency = async (
  file: string,
  outputOptions: OpenOutputOptions
): Promise<CalibrationOutcome> => {
  const engine = new Engine([], SAMPLE_RATE, drumSounds, CALIBRATION_TEMPO)
  const { output, problems } = await openOutput(engine, outputOptions)
  const clock =
    output instanceof StreamOutput && output.kind === 'stream'
      ? streamClock(engine, output)
      : undefined
  let outcome: CalibrationOutcome = { quit: false }
  const app = render(
    <Calibrate
      start={clock === undefined ? undefined : () => new Calibration(clock)}
      unavailable={problems.length === 0 ? undefined : problems.join('; ')}
      file={file}
      save={(latency) => {
        try {
          const backup = keepSettings({ latency }, file)
          return backup === undefined
            ? undefined
            : {
                note: `It had a mistake in it, so the old one is kept as ${backup}`,
              }
        } catch (error) {
          return { problem: (error as Error).message }
        }
      }}
      onFinish={(finished) => {
        outcome = finished
      }}
    />,
    // Ctrl+C quits tBand here, not just this screen.
    { alternateScreen: true, exitOnCtrlC: false }
  )
  try {
    await app.waitUntilExit()
  } finally {
    output.close()
  }

  return outcome
}
