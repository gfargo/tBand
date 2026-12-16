import test from 'ava'
import {
  describeKeyDifference,
  unexpectedKeyDifferences,
} from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { Band } from '../band/band.js'
import { BAR_TICKS } from '../song/song.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { APP_KEYS, BAND_KEYS, sharedAction } from '../ui/keys.js'
import { RATE } from './helpers.js'
import { inkKey } from './terminal.js'

test("tBand's keys differ from the shared ones only as tSoundKit lists", (t) => {
  const unexpected = unexpectedKeyDifferences('tband', BAND_KEYS, APP_KEYS)
  t.deepEqual(
    unexpected,
    [],
    unexpected
      .map(({ status, difference }) =>
        [status, describeKeyDifference(difference)].join(': ')
      )
      .join('\n')
  )
})

test('help stays on ? alone, so plain / is free for the next scene', (t) => {
  t.deepEqual(BAND_KEYS.help?.keys, [{ char: '/', shift: true }])
})

test('/ picks the next scene and ? opens the help', (t) => {
  const band = new Band(RATE)
  band.song.loopTicks = BAR_TICKS
  band.addScene(false)
  band.goToScene(0)
  const controls = new Controls({ band })
  controls.handleInput('/', inkKey())
  t.is(band.song.scene, 1)
  t.false(controls.getState().showHelp)
  controls.handleInput('?', inkKey())
  t.true(controls.getState().showHelp)
  t.is(band.song.scene, 1)
  controls.handleInput('?', inkKey())
  t.false(controls.getState().showHelp)
  controls.dispose()
})

test('tBand has every shared action but saving MIDI and the set picker', (t) => {
  // 9 changes the scale, and sets are in each track's sound list, so ` keeps
  // the piano roll.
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
    'snapLoop',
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
  t.is(action('*'), 'snapLoop')
  t.is(action('8', { shift: true }), 'snapLoop')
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
  // ` shows the piano roll rather than opening a set picker.
  t.is(action('`'), undefined)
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
  t.is(loop.get('tempo (Shift: ±5), tap it'), '- =  0')
  t.is(loop.get('click, scale'), '5  9')
  t.is(loop.get('grid (new notes), snap'), '8  *')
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
