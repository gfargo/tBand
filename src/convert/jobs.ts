import {
  defineJobs,
  jobModule,
  withTransfer,
} from '@gfargo/tsoundkit/worker-pool'
import { analyse } from './analyse.js'
import { buildKit, type KitInput } from './kit.js'

/*
The Convert screen's listening, run on tSoundKit's worker thread so the
keys and the sound go on while a recording is turned into notes or hits,
and while a kit made from it is written and read back.
*/
export const jobs = defineJobs({
  analyse: ({
    audio,
    rate,
    what,
  }: {
    audio: Float32Array
    rate: number
    what: 'notes' | 'hits'
  }) => analyse(audio, rate, what),
  /**
  The "kit" target's making, writing and reading back, with the pads'
  sounds moved back rather than copied.
  */
  makeKit: (input: KitInput) => withTransfer(buildKit(input)),
})

export const convertJobs = jobModule(new URL('jobs.js', import.meta.url), jobs)
