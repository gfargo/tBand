import test from 'ava'
import { KeyTracker } from '../input/key-tracker.js'

const setup = () => {
  const events: string[] = []
  const tracker = new KeyTracker({
    onDown(key) {
      events.push(`down ${key}`)
    },
    onUp(key) {
      events.push(`up ${key}`)
    },
  })
  return { tracker, events }
}

test('with key releases, a press and release play and stop a key', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'press')
  tracker.handle('a', 'repeat')
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a'])
  t.is(tracker.mode, 'native')
})

test('a press after a lost release strikes the key again', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'press')
  // The release never arrives, for example because focus moved away.
  tracker.handle('a', 'press')
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a', 'down a', 'up a'])
  t.false(tracker.isHeld('a'))
})

test('releaseAll lets go of keys whose release never came', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'press')
  tracker.releaseAll()
  tracker.handle('a', 'press')
  t.deepEqual(events, ['down a', 'up a', 'down a'])
  tracker.dispose()
})
