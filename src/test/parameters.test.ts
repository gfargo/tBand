import test from 'ava'
import { cloneSound } from '../engine/patch.js'
import { LIBRARY } from '../sounds/library.js'
import { parametersFor } from '../ui/parameters.js'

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
