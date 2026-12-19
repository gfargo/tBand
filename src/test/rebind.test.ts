import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { currentLayout, setLayout } from '../band/layout.js'
import { readSettings } from '../settings.js'
import { playFooter } from '../ui/app.js'
import { helpSections } from '../ui/help.js'
import { appKeysFor, BAND_KEYS, keyLabel, sharedAction } from '../ui/keys.js'
import { inkKey } from './terminal.js'

// One test file, so one process: the key map is changed here and nowhere
// else. The layout goes first, as at start-up, and the keys are checked
// against that layout's keys, so a binding is tried with a layout that
// isn't the default.
setLayout('azerty')

const apply = (keys: unknown) =>
  applyKeysSetting(BAND_KEYS, keys as Record<string, unknown>, {
    own: appKeysFor(currentLayout()),
    app: 'tBand',
    source: 'settings.json',
  })

test('a clash with a key the layout plays is refused, naming both', (t) => {
  // On AZERTY the top row plays, and Q is one of its keys.
  const problems = apply({ record: 'q' })
  t.is(problems.length, 1)
  t.regex(problems[0]!, /record/v)
  t.is(keyLabel('record'), 'Enter')
})

test('a clash with another action is refused', (t) => {
  const problems = apply({ record: 'Space' })
  t.is(problems.length, 1)
  t.is(keyLabel('record'), 'Enter')
})

test('quit cannot be moved', (t) => {
  const problems = apply({ quit: 'x' })
  t.is(problems.length, 1)
  t.is(keyLabel('quit'), 'Ctrl+C')
})

test('a bound key works in a non-default layout and shows in the footer and help', (t) => {
  t.is(currentLayout(), 'azerty')
  const free = apply({ record: 'Ctrl+R' })
  t.deepEqual(free, [])
  t.is(keyLabel('record'), 'Ctrl+R')
  const press = (input: string, flags: Parameters<typeof inkKey>[0]) =>
    sharedAction(normalizeKey(input, inkKey(flags)))
  t.is(press('r', { ctrl: true }), 'record')
  t.is(press('\r', { return: true }), undefined)
  const footer = playFooter({ state: 'stopped', hasLoop: false }, 98)
  t.true(footer.startsWith('Ctrl+R rec'))
  const loop = helpSections(undefined, 'azerty').find(
    ([title]) => title === 'Loop'
  )![1]
  t.is(loop[0]![0], 'Ctrl+R')
})

test('the settings file keeps keys and playerBuffer, and a bad one is skipped', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({ keys: { record: 'r' }, playerBuffer: 2, player: 'afplay' })
  )
  const { values, problems } = readSettings(file)
  t.deepEqual(values.keys, { record: 'r' })
  t.is(values.playerBuffer, 2)
  t.true(problems.some((line) => line.includes('"player"')))
  fs.writeFileSync(file, JSON.stringify({ playerBuffer: 9 }))
  const bad = readSettings(file)
  t.is(bad.values.playerBuffer, undefined)
  t.is(bad.problems.length, 1)
})
