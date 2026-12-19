import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import {
  inkKey,
  nextTurn,
  peakOf,
  sine,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import { LIBRARY } from '../sounds/library.js'
import { setPreview, setSound } from '../sounds/sets.js'
import { Controls } from '../ui/controls.js'
import { RATE } from './helpers.js'

// These tests have the slices folder to themselves, emptied before each, so
// they know every set in the sound lists.
const slices = temporaryFolder('tband-hear-')
process.env['TSOUNDKIT_SLICES_DIR'] = slices

test.beforeEach(() => {
  for (const entry of fs.readdirSync(slices)) {
    fs.rmSync(path.join(slices, entry), { recursive: true })
  }
})

/**
Save a one-slice set, `age` seconds newer than now, so the newest come
first in the lists.
*/
const saveSet = (
  name: string,
  sound: Float32Array,
  kind: SliceKind = 'instrument',
  age = 0
): string => {
  const { folder } = saveSliceSet(
    name,
    {
      data: sound,
      sampleRate: RATE,
      trim: { start: 0, end: sound.length },
      markers: [],
    },
    {
      directory: slices,
      replace: true,
      kind,
      notes: kind === 'instrument' ? [57] : undefined,
    }
  )
  const when = Date.now() / 1000 + age
  fs.utimesSync(path.join(folder, 'slices.json'), when, when)
  return folder
}

/**
The loudest the band plays over the next `seconds`.
*/
const listen = (band: Band, seconds: number) => {
  let peak = 0
  const frames = Math.round(seconds * RATE)
  for (let done = 0; done < frames; done += 441) {
    peak = Math.max(peak, peakOf(band.engine.render(441)))
  }

  return peak
}

const QUIET = 1e-4

/**
Turn the selected track's echo and reverb off, so a preview stops when its
slice does. A preview plays through the track's effects, so with them on it
rings on after.
*/
const dry = (band: Band): void => {
  Object.assign(band.trackState.sound.effects, { delayMix: 0, reverbSend: 0 })
}

/**
Step to the next or previous sound, and dry it.
*/
const step = (band: Band, direction: 1 | -1 = 1): void => {
  band.stepSound(direction)
  dry(band)
}

/**
A band on the lead track, on its last built-in sound: the next , lands on
the newest set.
*/
const onLead = (band = new Band(RATE)): Band => {
  band.selectTrack(3)
  const list = band.sounds()
  const first = list.findIndex((sound) => sound.sampleSet !== undefined)
  band.setSound(list.at(first - 1)!)
  return band
}

test.serial('landing on a set with , or . plays a taste of it', async (t) => {
  saveSet('taste-hum', sine(220, 0.5, RATE))
  const band = onLead()
  step(band)
  t.is(band.trackState.sound.sampleSet, 'taste-hum')
  await nextTurn()
  t.true(listen(band, 0.3) > 0.05)
  // The slice ends and nothing goes on playing.
  listen(band, 0.4)
  t.true(listen(band, 0.5) < QUIET)
})

test.serial('a set of hits on drums plays its first slice', async (t) => {
  saveSet('taste-hits', sine(300, 0.2, RATE, 0.8), 'hits')
  const band = new Band(RATE)
  const list = band.sounds()
  const index = list.findIndex((sound) => sound.name === 'Set: taste-hits')
  band.setSound(list[index - 1]!)
  t.true(listen(band, 0.5) < QUIET)
  band.stepSound(1)
  t.is(band.trackState.sound.sampleSet, 'taste-hits')
  await nextTurn()
  t.true(listen(band, 0.15) > 0.05)
})

test.serial('a preview lasts two seconds at most and fades out', async (t) => {
  saveSet('taste-long', sine(220, 5, RATE))
  const band = onLead()
  step(band)
  await nextTurn()
  t.true(listen(band, 1.7) > 0.05)
  listen(band, 0.4)
  t.true(listen(band, 1) < QUIET)

  // The first slice as cut, at its own note: not pitched, only cut short.
  const preview = setPreview(band.trackState.sound, RATE)!
  t.is(preview.length, 2 * RATE)
  t.true(Math.abs(preview.at(-1)!) < 1e-3)
  t.true(peakOf(preview.subarray(0, RATE)) > 0.4)
})

test.serial(
  'the newest preview takes the place of the one before',
  async (t) => {
    saveSet('next-long', sine(220, 3, RATE), 'instrument', 20)
    saveSet('next-short', sine(330, 0.1, RATE), 'instrument', 10)
    const band = onLead()
    step(band)
    t.is(band.trackState.sound.sampleSet, 'next-long')
    await nextTurn()
    t.true(listen(band, 0.3) > 0.05)
    step(band)
    t.is(band.trackState.sound.sampleSet, 'next-short')
    await nextTurn()
    listen(band, 0.3)
    // The long one would still be playing.
    t.true(listen(band, 0.5) < QUIET)
  }
)

test.serial('holding , or . plays only the set it stops on', async (t) => {
  saveSet('held-long', sine(220, 3, RATE), 'instrument', 20)
  saveSet('held-short', sine(330, 0.1, RATE), 'instrument', 10)
  const band = onLead()
  // Two presses handled together, as when a key repeats.
  step(band)
  step(band)
  t.is(band.trackState.sound.sampleSet, 'held-short')
  await nextTurn()
  t.true(listen(band, 0.1) > 0.05)
  listen(band, 0.2)
  t.true(listen(band, 0.5) < QUIET)
})

test.serial(
  'opening the Sound screen or a song plays no preview',
  async (t) => {
    saveSet('quiet-hum', sine(220, 1, RATE))
    const band = new Band(RATE)
    const controls = new Controls({ band })
    controls.handleInput('4', inkKey())
    controls.handleInput('o', inkKey())
    t.is(controls.getState().view, 'sound')
    // Picked outright, as when a song that plays it opens.
    band.setSound(
      setSound({ name: 'quiet-hum', kind: 'instrument', slices: 1 }, 'lead')
    )
    t.is(band.trackState.sound.sampleSet, 'quiet-hum')
    await nextTurn()
    t.true(listen(band, 0.5) < QUIET)
    controls.dispose()
  }
)

test.serial(
  'a preview stops on another track, Esc, or a sound that is no set',
  async (t) => {
    saveSet('stop-long', sine(220, 3, RATE))
    const band = onLead()
    const controls = new Controls({ band })
    const hear = async () => {
      onLead(band)
      step(band)
      await nextTurn()
      t.true(listen(band, 0.2) > 0.05)
    }

    await hear()
    band.selectTrack(0)
    listen(band, 0.1)
    t.true(listen(band, 0.3) < QUIET)

    await hear()
    controls.handleInput('o', inkKey())
    controls.handleInput('', inkKey({ escape: true }))
    t.is(controls.getState().view, 'play')
    listen(band, 0.1)
    t.true(listen(band, 0.3) < QUIET)

    await hear()
    step(band, -1)
    t.is(band.trackState.sound.sampleSet, undefined)
    await nextTurn()
    listen(band, 0.1)
    t.true(listen(band, 0.3) < QUIET)
    controls.dispose()
  }
)

test.serial('a set that can’t be played stays quiet', async (t) => {
  const folder = saveSet('broken-hum', sine(220, 1, RATE))
  fs.rmSync(path.join(folder, '01.wav'))
  const band = onLead()
  t.notThrows(() => {
    band.stepSound(1)
  })
  // Stepped over, round to the first sound.
  t.is(band.trackState.sound.name, LIBRARY.lead[0]!.name)
  await nextTurn()
  t.true(listen(band, 0.5) < QUIET)
  // Nothing to preview from a set that isn't loaded.
  t.is(
    setPreview(
      setSound({ name: 'broken-hum', kind: 'instrument', slices: 1 }, 'lead'),
      RATE
    ),
    undefined
  )
})

test.serial(
  'a preview plays through the track’s effects and level, as the set will',
  async (t) => {
    saveSet('wet-hum', sine(220, 0.2, RATE))
    const band = onLead()
    // The lead's first sound, which a set starts from, has an echo.
    band.stepSound(1)
    t.true(band.trackState.sound.effects.delayMix > 0)
    await nextTurn()
    t.true(listen(band, 0.2) > 0.05)
    // The slice has ended, and its echo goes on.
    t.true(listen(band, 0.6) > 0.005)

    // At half the track's volume, the preview is half as loud.
    const loud = (volume: number) => {
      dry(band)
      band.trackState.sound.volume = volume
      band.stopPreview()
      listen(band, 0.3)
      band.engine.now({
        type: 'preview',
        track: band.track,
        sound: sine(220, 0.2, RATE),
      })
      return listen(band, 0.2)
    }

    const full = loud(0.8)
    const half = loud(0.4)
    t.true(half > full * 0.4 && half < full * 0.6, `${half} of ${full}`)
  }
)

test.serial('a muted track plays no preview, and says why', async (t) => {
  saveSet('muted-hum', sine(220, 0.5, RATE))
  const band = onLead()
  const controls = new Controls({ band })
  controls.handleInput('6', inkKey())
  t.true(band.trackState.muted)
  controls.handleInput('.', inkKey())
  t.is(band.trackState.sound.sampleSet, 'muted-hum')
  t.is(band.message, 'Lead: Set: muted-hum; muted, so no preview')
  await nextTurn()
  t.true(listen(band, 0.5) < QUIET)

  // Heard again, it previews again.
  controls.handleInput('6', inkKey())
  onLead(band)
  controls.handleInput('.', inkKey())
  t.is(band.message, 'Lead: Set: muted-hum')
  await nextTurn()
  t.true(listen(band, 0.3) > 0.05)
  controls.dispose()
})

test.serial(
  'a track unheard while another is soloed plays no preview',
  async (t) => {
    saveSet('solo-hum', sine(220, 0.5, RATE))
    const band = onLead()
    band.toggleSolo(0)
    band.stepSound(1)
    t.is(band.message, 'Lead: Set: solo-hum; Drums is soloed, so no preview')
    await nextTurn()
    t.true(listen(band, 0.5) < QUIET)
  }
)
