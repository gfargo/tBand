import test from 'ava'
import { soundState } from '../ui/app.js'

const output = (
  kind: 'stream' | 'silent',
  name: string
): Parameters<typeof soundState>[0]['output'] => {
  const fake: Partial<NonNullable<Parameters<typeof soundState>[0]['output']>> =
    { kind, name }
  return fake as NonNullable<Parameters<typeof soundState>[0]['output']>
}

test('the header says off only when no sound was asked for', (t) => {
  t.deepEqual(soundState({ output: output('silent', 'off'), soundOff: true }), {
    off: true,
  })
})

test('no player found is a problem, not a choice', (t) => {
  t.deepEqual(
    soundState({ output: output('silent', 'off'), soundOff: false }),
    { noPlayer: true }
  )
})

test('a player that gave up says so', (t) => {
  t.deepEqual(
    soundState({ output: output('stream', 'off'), soundOff: false }),
    { failed: true }
  )
})

test('a working player shows nothing unusual', (t) => {
  t.deepEqual(
    soundState({ output: output('stream', 'sox'), soundOff: false }),
    { player: 'sox' }
  )
})
