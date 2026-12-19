import test from 'ava'
import type { Key } from 'ink'
import { inkKey } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { cloneSound, TRACK_KINDS } from '../engine/patch.js'
import { LIBRARY } from '../sounds/library.js'
import { Controls } from '../ui/controls.js'
import { parameterName, parametersFor, sectionStep } from '../ui/parameters.js'
import { RATE } from './helpers.js'

const filterAttack = () => {
  const base = LIBRARY.bass.find((sound) => sound.name === 'Acid Squelch')!
  const sound = cloneSound(base)
  const attack = parametersFor(sound, 'kick').find(
    (parameter) => parameter.id === 'filterEnv.attack'
  )!
  return { sound, attack }
}

test('a time at 1 ms moves up with the arrow key', (t) => {
  const { sound, attack } = filterAttack()
  t.is(attack.get(sound), 0.001)
  attack.change(sound, 1, false)
  t.is(attack.format(sound), '2 ms')
  attack.change(sound, -1, false)
  t.is(attack.format(sound), '1 ms')
})

test('every setting goes back to the saved sound', (t) => {
  for (const kind of TRACK_KINDS) {
    for (const saved of LIBRARY[kind]) {
      const sound = cloneSound(saved)
      for (const parameter of parametersFor(sound, 'snare')) {
        const before = parameter.format(saved)
        parameter.change(sound, 1, true)
        parameter.copy(sound, saved)
        t.is(parameter.format(sound), before, `${saved.name} ${parameter.id}`)
      }
    }
  }
})

test('sections step to the next start, and back a start at a time', (t) => {
  const parameters = parametersFor(cloneSound(LIBRARY.bass[0]!))
  const groups = parameters.map((parameter) => parameter.group)
  const starts = groups
    .map((group, index) => (groups[index - 1] === group ? -1 : index))
    .filter((index) => index >= 0)
  const [, second = 0, third = 0] = starts
  t.is(sectionStep(parameters, 0, 1), second)
  t.is(sectionStep(parameters, second + 1, 1), third)
  // From inside a section, back goes to its start, then to the one before.
  t.is(sectionStep(parameters, third + 1, -1), third)
  t.is(sectionStep(parameters, third, -1), second)
  t.is(sectionStep(parameters, 0, -1), 0)
  const last = parameters.length - 1
  t.is(sectionStep(parameters, last, 1), last)
})

test('settings are named in sentence case', (t) => {
  const parameters = parametersFor(cloneSound(LIBRARY.bass[0]!))
  const named = (id: string) =>
    parameterName(parameters.find((parameter) => parameter.id === id)!)
  t.is(named('cutoff'), 'Filter cutoff')
  t.is(named('fm'), 'Osc 2 FM amount')
  t.is(named('ampEnv.attack'), 'Amp env attack')
  const pads = parametersFor(cloneSound(LIBRARY.drums[0]!), 'kick')
  t.is(parameterName(pads[0]!), 'Kick tune')
})

const press = (controls: Controls, input: string, key: Partial<Key> = {}) => {
  controls.handleInput(input, inkKey(key))
}

test('{ } and Page keys move between sections on the Sound screen', (t) => {
  const band = new Band(RATE)
  band.selectTrack(1)
  const controls = new Controls({ band, initialView: 'sound' })
  const parameters = parametersFor(band.trackState.sound)
  const groupOf = () => parameters[controls.getState().soundParameter]!.group
  press(controls, '}', { shift: true })
  t.is(groupOf(), 'Osc 2')
  press(controls, '', { pageDown: true })
  t.is(groupOf(), 'Filter')
  press(controls, '{', { shift: true })
  t.is(groupOf(), 'Osc 2')
  press(controls, '', { pageUp: true })
  t.is(groupOf(), 'Osc 1')
  // [ ] still change the octave there, and { } do elsewhere.
  press(controls, ']')
  t.is(band.trackState.octave, 1)
  controls.set({ view: 'play' })
  press(controls, '}', { shift: true })
  t.is(band.trackState.octave, 2)
  controls.dispose()
})

test('l puts the selected setting back on the Sound screen only', (t) => {
  const band = new Band(RATE)
  band.selectTrack(1)
  const controls = new Controls({ band, initialView: 'sound' })
  const { sound } = band.trackState
  const saved = LIBRARY.bass.find((each) => each.name === sound.name)!
  const index = parametersFor(sound).findIndex(
    (parameter) => parameter.id === 'cutoff'
  )
  controls.set({ soundParameter: index })
  press(controls, '', { rightArrow: true })
  t.not(sound.synth!.cutoff, saved.synth!.cutoff)
  controls.set({ view: 'play' })
  press(controls, 'l')
  t.not(sound.synth!.cutoff, saved.synth!.cutoff)
  controls.set({ view: 'sound' })
  press(controls, 'l')
  t.is(sound.synth!.cutoff, saved.synth!.cutoff)
  t.regex(band.message ?? '', /^Filter cutoff back to .+ \(was .+\)$/v)
  press(controls, 'l')
  t.regex(band.message ?? '', /is already/v)
  // A sound with no saved version has nothing to go back to.
  sound.name = 'Mine'
  press(controls, 'l')
  t.regex(band.message ?? '', /isn't a saved sound/v)
  controls.dispose()
})
