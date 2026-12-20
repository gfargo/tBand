import process from 'node:process'
import test from 'ava'
import { loadedSetPreview } from '@gfargo/tsoundkit/sample-sets'
import { loadSliceSet, saveSliceSet } from '@gfargo/tsoundkit/slices'
import { sine, temporaryFolder } from '@gfargo/tsoundkit/testing'
import {
  loadSet,
  preloadSet,
  setPreview,
  setSound,
  type SetWorker,
} from '../sounds/sets.js'
import { RATE } from './helpers.js'

// The preview as , and . land on a set is its first slice. Its level used to
// be worked out from every slice of the set each time, on the main thread,
// which held the keys and the sound up for a long set; now it is kept with
// the set.
const slices = temporaryFolder('tband-level-')
process.env['TSOUNDKIT_SLICES_DIR'] = slices

/**
Save a set of `count` slices, each a tone a little louder than the last.
*/
const saveSet = (name: string, count: number): string => {
  const each = Math.round(0.4 * RATE)
  const data = new Float32Array(each * count)
  for (let index = 0; index < count; index++) {
    data.set(
      sine(200 + 40 * index, 0.4, RATE, 0.2 + 0.05 * index),
      index * each
    )
  }

  const markers = Array.from({ length: count - 1 }, (_, at) => (at + 1) * each)
  return saveSliceSet(
    name,
    { data, sampleRate: RATE, trim: { start: 0, end: data.length }, markers },
    {
      directory: slices,
      replace: true,
      kind: 'instrument',
      notes: Array.from({ length: count }, (_, index) => 48 + index),
    }
  ).folder
}

/**
A slice that counts how often it is gone through from start to end, as
working out a set's level from its loudest slice does.
*/
const counted = (sound: Float32Array, reads: { count: number }) => {
  const copy = Float32Array.from(sound)
  const values = Float32Array.prototype[Symbol.iterator]
  Object.defineProperty(copy, Symbol.iterator, {
    value() {
      reads.count++
      return values.call(copy)
    },
  })
  return copy
}

test.serial('a set preview is what tSoundKit plays, sample for sample', (t) => {
  const folder = saveSet('level-same', 6)
  const sound = setSound(
    { name: 'level-same', kind: 'instrument', slices: 6 },
    'lead'
  )
  t.true(loadSet(sound, RATE).loaded)
  const expected = loadedSetPreview(loadSliceSet(folder, RATE), {
    sampleRate: RATE,
  })!
  t.deepEqual(setPreview(sound, RATE), expected)
  // And again, from the level kept with the set.
  t.deepEqual(setPreview(sound, RATE), expected)
})

test.serial(
  'a set read on the worker is previewed without going through its slices',
  async (t) => {
    const folder = saveSet('level-worker', 8)
    const reads = { count: 0 }
    const read = loadSliceSet(folder, RATE)
    const set = {
      ...read,
      slices: read.slices.map((slice, index) =>
        index === 0 ? slice : { ...slice, sound: counted(slice.sound, reads) }
      ),
    }
    // The probe works: tSoundKit's own preview goes through every slice.
    loadedSetPreview(set, { sampleRate: RATE })
    t.is(reads.count, 7)
    reads.count = 0

    const jobs: string[] = []
    const worker = {
      async run(job: string) {
        jobs.push(job)
        // As the loadSliceSet job gives it back: not levelled, gain 1.
        return { ok: true, value: { ...set, gain: 1 } }
      },
    } as unknown as SetWorker
    const sound = setSound(
      { name: 'level-worker', kind: 'instrument', slices: 8 },
      'lead'
    )
    await preloadSet(sound, RATE, worker)
    t.deepEqual(jobs, ['loadSliceSet'])
    // Picking it reads nothing more: it's the set the worker read.
    t.true(loadSet(sound, RATE).loaded)
    const first = setPreview(sound, RATE)
    const again = setPreview(sound, RATE)
    t.is(reads.count, 0)
    t.deepEqual(first, loadedSetPreview(read, { sampleRate: RATE }))
    t.deepEqual(again, first)
  }
)
