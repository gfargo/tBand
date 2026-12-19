import test from 'ava'
import { openOutput } from '../audio/output.js'
import { soundState } from '../ui/app.js'

const engine = {
  frame: 0,
  render: (frames: number) => new Float32Array(frames * 2),
}

test('the header says off for --output none and off', async (t) => {
  for (const prefer of ['none', 'off']) {
    // eslint-disable-next-line no-await-in-loop -- one at a time
    const { output } = await openOutput(engine, { prefer })
    t.deepEqual(soundState({ output }), { off: true })
    output.close()
  }
})

test('no player found is a problem, not a choice', async (t) => {
  const { output } = await openOutput(engine, { isInstalled: () => false })
  t.deepEqual(soundState({ output }), { noPlayer: true })
  output.close()
})

test('before the sound starts there is nothing to say', (t) => {
  t.is(soundState({ output: undefined }), undefined)
})
