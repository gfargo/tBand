import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { APP_RENDER_OPTIONS } from '@gfargo/tsoundkit/start'
import { delay, inkKey, FakeKeys, FakeScreen } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import App, { MIN_COLUMNS, MIN_ROWS } from '../ui/app.js'
import { Controls, quitQuestion } from '../ui/controls.js'
import { RATE } from './helpers.js'

// Ctrl+C is tBand's own quit key, as in the other apps, not Ink's: one press
// quits from every screen, and runUntilExit saves on the way out.

/**
The Convert screen as Controls sees it, doing what `work.now` says.
*/
const converting = () => {
  const work: { now: 'recording' | 'converting' | undefined } = {
    now: undefined,
  }
  return {
    work,
    convert: {
      count: () => 1,
      change() {},
      run() {},
      activity: () => work.now,
    },
  }
}

const quitting = (
  setUp?: (controls: Controls) => void,
  convert = converting()
) => {
  const band = new Band(RATE)
  const quits = { count: 0 }
  const controls = new Controls({
    band,
    convert: convert.convert,
    onQuit() {
      quits.count++
    },
  })
  controls.setRoom({ width: MIN_COLUMNS, height: MIN_ROWS })
  controls.setHelpPages(1)
  setUp?.(controls)
  return { band, controls, quits, work: convert.work }
}

const ctrlC = (
  controls: Controls,
  eventType?: 'press' | 'repeat' | 'release'
) => {
  controls.handleInput('c', inkKey({ ctrl: true, eventType }))
}

test('Ctrl+C quits from the main screen', (t) => {
  const { controls, quits } = quitting()
  ctrlC(controls)
  t.is(quits.count, 1)
  controls.dispose()
})

test('Ctrl+C quits with the help open', (t) => {
  const { controls, quits } = quitting((each) => {
    each.handleInput('?', inkKey())
  })
  t.true(controls.getState().showHelp)
  ctrlC(controls)
  t.is(quits.count, 1)
  controls.dispose()
})

test('Ctrl+C quits with the sample sets open', (t) => {
  const { controls, quits } = quitting((each) => {
    each.handleInput('`', inkKey())
  })
  t.not(controls.getState().sets, undefined)
  ctrlC(controls)
  t.is(quits.count, 1)
  controls.dispose()
})

test('Ctrl+C quits while a name is typed', (t) => {
  const { controls, quits } = quitting((each) => {
    each.set({ view: 'song', naming: 'Night bus' })
  })
  ctrlC(controls)
  t.is(quits.count, 1)
  controls.dispose()
})

test('Ctrl+C quits behind the too-small screen', (t) => {
  const { controls, quits } = quitting((each) => {
    each.setRoom({ width: 30, height: 10 })
  })
  // Other keys do nothing there.
  controls.handleInput('?', inkKey())
  t.false(controls.getState().showHelp)
  ctrlC(controls)
  t.is(quits.count, 1)
  controls.dispose()
})

for (const where of ['main', 'help', 'sets'] as const) {
  test(`in kitty terminals Ctrl+C quits on its press only (${where})`, (t) => {
    const { controls, quits } = quitting((each) => {
      if (where === 'help') {
        each.handleInput('?', inkKey({ eventType: 'press' }))
      } else if (where === 'sets') {
        each.handleInput('`', inkKey({ eventType: 'press' }))
      }
    })
    ctrlC(controls, 'press')
    ctrlC(controls, 'repeat')
    ctrlC(controls, 'release')
    t.is(quits.count, 1)
    controls.dispose()
  })
}

// While the Convert screen records or converts, quitting would drop the
// work without a word, so Ctrl+C asks first, as tSampler does.

for (const activity of ['converting', 'recording'] as const) {
  test(`Ctrl+C asks before quitting while ${activity}, and a second one quits`, (t) => {
    const { band, controls, quits, work } = quitting((each) => {
      each.set({ view: 'convert' })
    })
    work.now = activity
    ctrlC(controls, 'press')
    t.is(quits.count, 0)
    t.is(controls.getState().confirm, 'quit')
    t.is(band.message, quitQuestion(activity))
    ctrlC(controls, 'release')
    t.is(quits.count, 0)
    ctrlC(controls, 'press')
    t.is(quits.count, 1)
    controls.dispose()
  })
}

test('the question says what is under way', (t) => {
  t.is(quitQuestion('converting'), 'Converting. Ctrl+C again quits')
  t.is(quitQuestion('recording'), 'Recording. Ctrl+C again quits')
})

test('any other key takes the quit question back', (t) => {
  const { band, controls, quits, work } = quitting((each) => {
    each.set({ view: 'convert' })
  })
  work.now = 'converting'
  ctrlC(controls, 'press')
  t.is(controls.getState().confirm, 'quit')
  controls.handleInput('', inkKey({ downArrow: true, eventType: 'press' }))
  t.is(controls.getState().confirm, undefined)
  t.not(band.message, quitQuestion('converting'))
  // So the next Ctrl+C asks again, rather than quitting.
  ctrlC(controls, 'press')
  t.is(quits.count, 0)
  t.is(controls.getState().confirm, 'quit')
  controls.dispose()
})

test('the quit question lapses after a few seconds', async (t) => {
  const { band, controls, quits, work } = quitting((each) => {
    each.set({ view: 'convert' })
  })
  work.now = 'recording'
  ctrlC(controls, 'press')
  t.is(band.message, quitQuestion('recording'))
  await delay(3200)
  t.is(controls.getState().confirm, undefined)
  t.not(band.message, quitQuestion('recording'))
  ctrlC(controls, 'press')
  t.is(quits.count, 0)
  controls.dispose()
})

test('without key events, a second Ctrl+C a moment later quits', async (t) => {
  const { controls, quits, work } = quitting()
  work.now = 'converting'
  ctrlC(controls)
  t.is(quits.count, 0)
  await delay(200)
  ctrlC(controls)
  // Told apart from a held key: it quits once no repeat follows.
  await delay(200)
  t.is(quits.count, 1)
  controls.dispose()
})

test('the question is asked from any screen while the work goes on', (t) => {
  const { controls, quits, work } = quitting((each) => {
    each.handleInput('?', inkKey({ eventType: 'press' }))
  })
  work.now = 'converting'
  ctrlC(controls, 'press')
  t.is(quits.count, 0)
  ctrlC(controls, 'press')
  t.is(quits.count, 1)
  controls.dispose()
})

test('Ctrl+C on the Convert screen quits at once when nothing is under way', (t) => {
  const { controls, quits } = quitting((each) => {
    each.set({ view: 'convert' })
  })
  ctrlC(controls, 'press')
  t.is(quits.count, 1)
  controls.dispose()
})

test.serial(
  'Ctrl+C reaches the quit key, not Ink, drawn as every app draws',
  async (t) => {
    const screen = new FakeScreen(80, 24)
    const input = new FakeKeys()
    let quit = false
    const app = render(
      <App
        band={new Band(RATE)}
        onQuit={() => {
          quit = true
        }}
      />,
      {
        ...APP_RENDER_OPTIONS,
        alternateScreen: false,
        kittyKeyboard: undefined,
        stdout: screen as unknown as NodeJS.WriteStream,
        stdin: input as unknown as NodeJS.ReadStream,
        stderr: screen as unknown as NodeJS.WriteStream,
        debug: true,
        patchConsole: false,
      }
    )
    await delay(50)
    input.press('?')
    await delay(30)
    input.press('\u{3}')
    await delay(100)
    t.true(quit)
    app.unmount()
  }
)
