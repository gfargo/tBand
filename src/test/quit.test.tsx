import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { APP_RENDER_OPTIONS } from '@gfargo/tsoundkit/start'
import { delay, inkKey, FakeKeys, FakeScreen } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import App, { MIN_COLUMNS, MIN_ROWS } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { RATE } from './helpers.js'

// Ctrl+C is tBand's own quit key, as in the other apps, not Ink's: one press
// quits from every screen, and runUntilExit saves on the way out.

const quitting = (setUp?: (controls: Controls) => void) => {
  const band = new Band(RATE)
  const quits = { count: 0 }
  const controls = new Controls({
    band,
    onQuit() {
      quits.count++
    },
  })
  controls.setRoom({ width: MIN_COLUMNS, height: MIN_ROWS })
  controls.setHelpPages(1)
  setUp?.(controls)
  return { controls, quits }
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
