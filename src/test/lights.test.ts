import test from 'ava'
import { controllerShow } from '../band/lights.js'

test('the controller says what the loop is doing', (t) => {
  const line = (loop: Parameters<typeof controllerShow>[0]['loop']) =>
    controllerShow({
      loop,
      muted: false,
      song: 'C minor',
      track: 'bass',
      sound: 'Sub',
    }).screen
  t.deepEqual(line('stopped'), ['tBand bass', 'C minor'])
  t.is(line('armed')?.[1], 'ready to record')
  t.is(line('first')?.[1], '* RECORDING')
  t.is(line('overdub')?.[1], '* RECORDING')
  t.is(line('playing')?.[1], '> playing')
})

test("the pads have the drums' colors", (t) => {
  const { pads } = controllerShow({
    loop: 'stopped',
    muted: false,
    song: '',
    track: 'drums',
    sound: 'Sub',
  })
  t.is(pads?.get(36), 'red')
  t.is(pads?.get(40), pads?.get(38))
})
