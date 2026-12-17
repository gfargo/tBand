import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'ava'
import {
  currentTheme,
  ink,
  paper,
  setTheme,
  TRACK_BRIGHT,
  TRACK_COLOR,
  TRACK_PAPER,
} from '../ui/theme.js'

test.serial('the dark theme keeps the colours tBand always had', (t) => {
  t.is(currentTheme(), 'dark')
  t.deepEqual(
    { ...TRACK_COLOR },
    { drums: 'red', bass: 'yellow', chords: 'cyan', lead: 'magenta' }
  )
  t.is(TRACK_BRIGHT.lead, 'magentaBright')
  t.is(TRACK_PAPER.drums, 'red')
  t.is(ink('yellow'), 'yellow')
  t.is(paper('gray'), 'gray')
  t.is(ink(undefined), undefined)
})

test.serial(
  'the light theme turns each colour darker, to read on white',
  (t) => {
    setTheme('light')
    try {
      t.is(TRACK_COLOR.drums, '#a40e26')
      t.is(TRACK_COLOR.chords, '#0a6b7c')
      t.is(TRACK_BRIGHT.bass, '#a16c00')
      // A lit key's colour behind black text is a lighter mid-tone.
      t.is(TRACK_PAPER.drums, '#e03127')
      t.is(paper('gray'), '#d0d7de')
      // White text, which stands out on black, is black on white.
      t.is(ink('white'), 'black')
      t.is(ink('black'), 'black')
      // A colour already themed, or one the theme doesn't know, stays.
      t.is(ink(TRACK_COLOR.lead), TRACK_COLOR.lead)
      t.is(ink(undefined), undefined)
    } finally {
      setTheme('dark')
    }
  }
)

const here = path.dirname(fileURLToPath(import.meta.url))

/**
Draw red text in the light theme in another process, with or without
NO_COLOR, as tBand would draw it.
*/
const drawLightRed = (noColor: boolean): string => {
  const theme = pathToFileURL(path.join(here, '../ui/theme.js')).href
  const script = `
    import React from 'react'
    import { render } from 'ink-testing-library'
    import { Text } from '@gfargo/tsoundkit/ink'
    import { ink, setTheme } from '${theme}'
    setTheme('light')
    const { lastFrame } = render(React.createElement(Text, { color: ink('red') }, 'kick'))
    process.stdout.write(lastFrame())
  `
  const environment: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: '3' }
  delete environment['NO_COLOR']
  if (noColor) {
    environment['NO_COLOR'] = '1'
  }

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    { encoding: 'utf8', env: environment, cwd: path.join(here, '../..') }
  )
  if (result.status !== 0) {
    throw new Error(result.stderr)
  }

  return result.stdout
}

test('NO_COLOR still draws the light theme without colours', (t) => {
  const escape = `${String.fromCodePoint(0x1b)}[`
  const colored = drawLightRed(false)
  t.true(colored.includes('kick'))
  t.true(colored.includes(escape))
  // The light theme's red, #a40e26.
  t.true(colored.includes('38;2;164;14;38'), JSON.stringify(colored))
  const plain = drawLightRed(true)
  t.is(plain, 'kick')
})
