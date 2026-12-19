import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { inkKey } from '@gfargo/tsoundkit/testing'
import { ACCENT_VELOCITY, Band, DEFAULT_VELOCITY } from '../band/band.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { RATE } from './helpers.js'

/**
A band that notes, in order, the keys it hears go down and the record and
play keys.
*/
const listening = () => {
  const band = new Band(RATE)
  const heard: string[] = []
  const keyDown = band.keyDown.bind(band)
  band.keyDown = (key, velocity) => {
    heard.push(key)
    return keyDown(key, velocity)
  }

  band.record = () => {
    heard.push('record')
  }

  band.playStop = () => {
    heard.push('play')
  }

  return { band, heard }
}

for (const [read, expected] of [
  ['z ', ['z', 'play']],
  [' z', ['play', 'z']],
  ['z\r', ['z', 'record']],
  ['\rz', ['record', 'z']],
  ['zx', ['z', 'x']],
  ['zx\r ', ['z', 'x', 'record', 'play']],
] as const) {
  test(`keys that arrive in one read all act: ${JSON.stringify(read)}`, (t) => {
    const { band, heard } = listening()
    const controls = new Controls({ band })
    controls.handleInput(read, inkKey())
    t.deepEqual(heard, expected)
  })
}

test('a capital in a read is the key with Shift, an accent', (t) => {
  const band = new Band(RATE)
  const velocities: number[] = []
  const keyDown = band.keyDown.bind(band)
  band.keyDown = (key, velocity) => {
    velocities.push(velocity ?? DEFAULT_VELOCITY)
    return keyDown(key, velocity)
  }

  const controls = new Controls({ band })
  controls.handleInput('Zx', inkKey())
  t.deepEqual(velocities, [ACCENT_VELOCITY, DEFAULT_VELOCITY])
})

test('Space and a play key in one read reach the app', async (t) => {
  const { band, heard } = listening()
  const { stdin, unmount } = render(<App band={band} />)
  await new Promise((resolve) => {
    setTimeout(resolve, 30)
  })
  stdin.write('z ')
  await new Promise((resolve) => {
    setTimeout(resolve, 30)
  })
  unmount()
  t.deepEqual(heard, ['z', 'play'])
})
