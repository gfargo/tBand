import test from 'ava'
import { keyClashes } from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { HELP_SECTIONS } from '../ui/help.js'
import { APP_KEYS, BAND_KEYS, sharedAction } from '../ui/keys.js'
import { inkKey } from './terminal.js'

test("none of tBand's own keys lands on a shared one", (t) => {
  t.deepEqual(keyClashes({ ...BAND_KEYS, ...APP_KEYS }), [])
})

test('tBand has every shared action but saving MIDI, which its 9 would take', (t) => {
  t.deepEqual(Object.keys(BAND_KEYS), [
    'record',
    'playStop',
    'takeBackNote',
    'takeBackLayer',
    'bringBack',
    'clear',
    'tempoDown',
    'tempoUp',
    'tapTempo',
    'click',
    'quantize',
    'help',
    'silence',
    'suspend',
    'quit',
  ])
})

const action = (input: string, flags: Parameters<typeof inkKey>[0] = {}) =>
  sharedAction(normalizeKey(input, inkKey(flags)))

test('keys stand for the same actions as in tPiano and tDrums', (t) => {
  t.is(action('\r', { return: true }), 'record')
  t.is(action(' '), 'playStop')
  t.is(action('\u{7F}', { backspace: true }), 'takeBackNote')
  t.is(action('\u{7F}', { backspace: true, shift: true }), 'takeBackLayer')
  t.is(action('\u{7F}', { backspace: true, meta: true }), 'takeBackLayer')
  t.is(action('y', { ctrl: true }), 'bringBack')
  t.is(action('\\'), 'clear')
  t.is(action('-'), 'tempoDown')
  t.is(action('_'), 'tempoDown')
  t.is(action('='), 'tempoUp')
  t.is(action('+'), 'tempoUp')
  t.is(action('0'), 'tapTempo')
  t.is(action('5'), 'click')
  t.is(action('8'), 'quantize')
  t.is(action('?'), 'help')
  t.is(action('', { escape: true }), 'silence')
  t.is(action('z', { ctrl: true }), 'suspend')
  t.is(action('c', { ctrl: true }), 'quit')
})

test("tBand's own keys are not shared actions", (t) => {
  // 9 changes the scale and | clears every track, as before.
  t.is(action('9'), undefined)
  t.is(action('|'), undefined)
  t.is(action('/'), undefined)
  t.is(action('c'), undefined)
  t.is(action('1'), undefined)
  t.is(action('', { tab: true }), undefined)
  // Y plays a note; only Ctrl+Y brings back.
  t.is(action('y'), undefined)
  t.is(action('Y', { shift: true }), undefined)
})

test('the help names the shared keys as before', (t) => {
  const loop = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Loop')![1].map(
      ([keys, what]) => [what, keys]
    )
  )
  t.is(loop.get('record / close / overdub'), 'Enter')
  t.is(loop.get('play / stop'), 'Space')
  t.is(
    loop.get('take back a note / bring back (Delete: layer)'),
    'Backspace  Ctrl+Y'
  )
  t.is(loop.get('clear track / all (×2)'), '\\  |')
  t.is(loop.get('tempo (Shift: ±5)'), '- =')
  t.is(loop.get('tap the tempo'), '0')
  t.is(loop.get('click, grid, scale'), '5  8  9')
  const screens = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Screens')![1].map(
      ([keys, what]) => [what, keys]
    )
  )
  t.is(screens.get('back, or silence'), 'Esc')
  t.is(screens.get('this help'), '?')
  t.is(screens.get('suspend (fg comes back)'), 'Ctrl+Z')
  t.is(screens.get('quit (it saves as you go)'), 'Ctrl+C')
})
