import test from 'ava'
import { keyClashes, SHARED_KEYS } from '@gfargo/tsoundkit/keymap'
import { inkKey } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import {
  keyAt,
  keyLabels,
  LAYOUT_ROWS,
  LAYOUTS,
  playForKey,
  setLayout,
  type Layout,
} from '../band/layout.js'
import { playFooter, soundFooter } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { helpSections } from '../ui/help.js'
import { appKeysFor, BAND_KEYS } from '../ui/keys.js'
import { RATE } from './helpers.js'

/**
Play with a layout for one test, and go back to QWERTY after.
*/
const withLayout = <T>(layout: Layout, run: () => T): T => {
  setLayout(layout)
  try {
    return run()
  } finally {
    setLayout('qwerty')
  }
}

for (const layout of LAYOUTS) {
  test(`no play key in ${layout} does another job`, (t) => {
    const clashes = keyClashes({ ...BAND_KEYS, ...appKeysFor(layout) })
    t.deepEqual(
      clashes,
      [],
      clashes.map((clash) => clash.join(' and ')).join('\n')
    )
  })

  test(`no play key in ${layout} lands on a key any tSoundKit app shares`, (t) => {
    // Every shared key, the ones tBand moves or leaves out included: - = 0
    // 5 8 9 ` / \ and the rest.
    const clashes = keyClashes({
      ...SHARED_KEYS,
      play: appKeysFor(layout)['play']!,
    }).filter((clash) => clash.includes('play'))
    t.deepEqual(
      clashes,
      [],
      clashes.map((clash) => clash.join(' and ')).join('\n')
    )
  })

  test(`${layout} has 21 play keys, each once`, (t) => {
    const keys = LAYOUT_ROWS[layout].join('')
    t.is(keys.length, 21)
    t.is(new Set(keys).size, 21)
  })
}

test('the layouts put the play keys in the same places', (t) => {
  t.deepEqual(LAYOUT_ROWS.qwertz, ['yxcvbnm', 'asdfghj', 'qwertzu'])
  t.deepEqual(LAYOUT_ROWS.azerty, ['wxcvbn,', 'qsdfghj', 'azertyu'])
  t.deepEqual(LAYOUT_ROWS.dvorak, [';qjkxbm', 'aoeuidh', "',.pyfg"])
  t.is(keyAt('z', 'qwertz'), 'y')
  t.is(keyAt('q', 'azerty'), 'a')
  t.is(keyAt('m', 'azerty'), ',')
  t.is(keyAt('s', 'dvorak'), 'o')
})

test('a layout plays the same notes and pads from the same places', (t) => {
  const musical = {
    key: { root: 0, mode: 'minor' as const },
    scale: 'diatonic' as const,
    octave: 0,
  }
  const lead = keyLabels('lead', musical)
  const drums = keyLabels('drums', musical)
  const pads = ['z', 'x', 'c', 'v', 'a', 's', 'q', 'r'].map((key) => [
    key,
    playForKey('drums', key, musical),
  ])
  for (const layout of LAYOUTS) {
    withLayout(layout, () => {
      t.deepEqual(keyLabels('lead', musical), lead)
      t.deepEqual(keyLabels('drums', musical), drums)
      for (const [key, played] of pads) {
        t.deepEqual(
          playForKey('drums', keyAt(key as string, layout), musical),
          played
        )
      }
    })
  }
})

const press = (controls: Controls, input: string) => {
  controls.handleInput(input, inkKey())
}

test.serial(
  'on AZERTY the comma plays, and the kit and Layers keys move',
  (t) => {
    withLayout('azerty', () => {
      const band = new Band(RATE)
      const controls = new Controls({ band })
      controls.handleInput('4', inkKey())
      t.is(band.trackState.sound.kind, 'lead')
      // W plays the note Z plays on QWERTY; the comma plays the seventh.
      t.true(band.keyDown('w'))
      band.keyUp('w')
      t.true(band.keyDown(','))
      band.keyUp(',')
      // M is no play key on AZERTY.
      t.false(band.keyDown('m'))
      const first = band.trackState.sound.name
      press(controls, ';')
      t.not(band.trackState.sound.name, first)
      press(controls, ':')
      t.is(band.trackState.sound.name, first)
      press(controls, 'm')
      t.is(controls.getState().view, 'layers')
      controls.dispose()
    })
  }
)

test.serial(
  'on Dvorak the screens move to the letters in their places',
  (t) => {
    withLayout('dvorak', () => {
      const band = new Band(RATE)
      const controls = new Controls({ band })
      press(controls, 'r')
      t.is(controls.getState().view, 'sound')
      press(controls, 'r')
      t.is(controls.getState().view, 'play')
      press(controls, 't')
      t.is(controls.getState().view, 'song')
      press(controls, 't')
      press(controls, 'c')
      t.is(controls.getState().view, 'convert')
      press(controls, 'c')
      press(controls, 's')
      t.is(controls.getState().view, 'layers')
      press(controls, 's')
      press(controls, 'n')
      t.is(controls.getState().view, 'scenes')
      press(controls, 'n')
      // On drums I is no pad, and no longer opens the Convert screen.
      t.is(band.trackState.sound.kind, 'drums')
      press(controls, 'i')
      t.is(controls.getState().view, 'play')
      // ; is the kick, where Z is on QWERTY.
      t.true(band.keyDown(';'))
      band.keyUp(';')
      controls.dispose()
    })
  }
)

test('QWERTZ swaps only Y and Z', (t) => {
  withLayout('qwertz', () => {
    const band = new Band(RATE)
    band.selectTrack(3)
    t.true(band.keyDown('y'))
    band.keyUp('y')
    t.true(band.keyDown('z'))
    band.keyUp('z')
    t.deepEqual(appKeysFor('qwertz')['kit'], appKeysFor('qwerty')['kit'])
  })
})

const helpKeys = (layout: Layout) =>
  new Map(
    helpSections(undefined, layout).flatMap(([, rows]) =>
      rows.map(([keys, what]) => [what, keys] as const)
    )
  )

test('the help shows the keys of the layout in use', (t) => {
  const qwerty = helpKeys('qwerty')
  t.is(qwerty.get('play (⇧ accent)'), 'Z–M A–J Q–U')
  t.is(qwerty.get('Sound: shape the sound'), 'O')
  t.is(qwerty.get('kick, snare, clap, rim'), 'Z X A Q')
  const qwertz = helpKeys('qwertz')
  t.is(qwertz.get('play (⇧ accent)'), 'Y–M A–J Q–U')
  t.is(qwertz.get('kick, snare, clap, rim'), 'Y X A Q')
  const azerty = helpKeys('azerty')
  t.is(azerty.get('play (⇧ accent)'), 'W–, Q–J A–U')
  t.is(azerty.get('kit or set, heard'), '; :')
  t.is(azerty.get('Layers: mute, delete'), 'M')
  t.is(azerty.get('kick, snare, clap, rim'), 'W X Q A')
  t.is(azerty.get('crash, ride, cowbell'), 'R E Z')
  const dvorak = helpKeys('dvorak')
  t.is(dvorak.get('play (⇧ accent)'), ";–M A–H '–G")
  t.is(dvorak.get('Sound: shape the sound'), 'R')
  t.is(dvorak.get('Song: name, open, save'), 'T')
  t.is(dvorak.get('Convert: audio, MIDI'), 'C')
  t.is(dvorak.get('Layers: mute, delete'), 'S')
  t.is(dvorak.get('Scenes: add, switch'), 'N')
  t.is(dvorak.get('next scene, at a bar'), 'Shift+N')
  t.is(dvorak.get('hear the last pad'), 'Z')
  t.is(dvorak.get('Sound: reset a setting'), 'L')
  t.is(dvorak.get('kit or set, heard'), 'W V')
  t.is(dvorak.get('kick, snare, clap, rim'), "; Q A '")
  // The help follows the layout tBand plays with.
  withLayout('dvorak', () => {
    t.is(
      new Map(
        helpSections().flatMap(([, rows]) =>
          rows.map(([keys, what]) => [what, keys] as const)
        )
      ).get('Sound: shape the sound'),
      'R'
    )
  })
})

test.serial('the footers name the layout’s keys', (t) => {
  withLayout('dvorak', () => {
    const footer = playFooter({ state: 'stopped', hasLoop: false }, 200)
    t.regex(footer, /W V kit {2}R sound {2}T song {2}S layers/v)
    t.regex(soundFooter(true, 200), /L reset {2}W V kit.*Z hear pad/v)
  })
  t.regex(
    playFooter({ state: 'stopped', hasLoop: false }, 200),
    /, \. kit {2}O sound {2}K song {2}; layers/v
  )
})
