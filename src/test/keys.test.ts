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
  // TBand now has every shared key on its shared place: 9 exports, ` picks a
  // sample set and / shows the help, as in the other apps. tSoundKit 0.23.0
  // still lists the old differences, which show here as gone; once its
  // KNOWN_KEY_DIFFERENCES drops them, this list is empty. Nothing else may
  // differ.
  const unexpected = unexpectedKeyDifferences('tband', BAND_KEYS, APP_KEYS)
  t.deepEqual(
    unexpected.map(
      ({ status, difference }) =>
        `${status}: ${describeKeyDifference(difference)}`
    ),
    [
      "gone: sampleSets isn't here (shared: `)",
      'gone: roll is on `, the shared key for sampleSets',
      "gone: exportMidi isn't here (shared: 9)",
      'gone: scale is on 9, the shared key for exportMidi',
      'gone: help is on ? (shared: ?, /)',
      'gone: nextScene is on /, the shared key for help',
    ]
  )
})

test('help is on ? and /, as in the other apps', (t) => {
  t.deepEqual(BAND_KEYS.help?.keys, [
    { char: '/', shift: true },
    { char: '/', shift: false },
  ])
})

test('" picks the next scene, ( the scale, and ? and / open the help', (t) => {
  const band = new Band(RATE)
  band.song.loopTicks = BAR_TICKS
  band.addScene(false)
  band.goToScene(0)
  const controls = new Controls({ band })
  controls.handleInput('"', inkKey({ shift: true }))
  t.is(band.song.scene, 1)
  t.false(controls.getState().showHelp)
  const { scale } = band.song
  controls.handleInput('(', inkKey({ shift: true }))
  t.not(band.song.scale, scale)
  controls.handleInput('/', inkKey())
  t.true(controls.getState().showHelp)
  t.is(band.song.scene, 1)
  controls.handleInput('?', inkKey())
  t.false(controls.getState().showHelp)
  // ' still opens the Scenes screen.
  controls.handleInput("'", inkKey())
  t.is(controls.getState().view, 'scenes')
  controls.dispose()
})

test('~ places the piano roll and ` opens the sample sets', (t) => {
  const band = new Band(RATE)
  const controls = new Controls({ band, initialRoll: 'off' })
  controls.handleInput('~', inkKey({ shift: true }))
  t.is(controls.getState().roll, 'below')
  controls.handleInput('`', inkKey())
  t.not(controls.getState().sets, undefined)
  t.is(controls.getState().roll, 'below')
  controls.handleInput('`', inkKey())
  t.is(controls.getState().sets, undefined)
  controls.dispose()
})

test('tBand has every shared action', (t) => {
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
    'exportMidi',
    'sampleSets',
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
  t.is(action('/'), 'help')
  t.is(action('9'), 'exportMidi')
  t.is(action('`'), 'sampleSets')
  t.is(action('', { escape: true }), 'silence')
  t.is(action('z', { ctrl: true }), 'suspend')
  t.is(action('c', { ctrl: true }), 'quit')
})

test("tBand's own keys are not shared actions", (t) => {
  // ( changes the scale, | clears every track, " picks the next scene and ~
  // places the piano roll.
  t.is(action('(', { shift: true }), undefined)
  t.is(action('|'), undefined)
  t.is(action('"', { shift: true }), undefined)
  t.is(action('~', { shift: true }), undefined)
  t.is(action('c'), undefined)
  t.is(action('1'), undefined)
  t.is(action('', { tab: true }), undefined)
  // Y plays a note; only Ctrl+Y brings back.
  t.is(action('y'), undefined)
  t.is(action('Y', { shift: true }), undefined)
})

test('the help names the shared keys', (t) => {
  const loop = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Loop')![1].map(
      ([keys, what]) => [what, keys]
    )
  )
  t.is(loop.get('rec / close / overdub'), 'Enter')
  t.is(loop.get('play / stop'), 'Space')
  t.is(loop.get('take back a note'), 'Backspace')
  t.is(loop.get('bring back'), 'Ctrl+Y')
  t.is(loop.get('clear track / all (×2)'), '\\  |')
  t.is(loop.get('tempo (⇧ ±5), tap'), '- =  0')
  t.is(loop.get('click, grid, snap'), '5 8 *')
  t.is(loop.get('export scene, scale'), '9  (')
  const screens = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Screens')![1].map(
      ([keys, what]) => [what, keys]
    )
  )
  t.is(screens.get('back, or silence'), 'Esc')
  t.is(screens.get('this help'), '? /')
  t.is(screens.get('next scene, at a bar'), '"')
  t.is(screens.get('suspend, quit'), 'Ctrl+Z Ctrl+C')
})
