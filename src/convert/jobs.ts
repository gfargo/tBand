import { defineJobs, jobModule } from '@gfargo/tsoundkit/worker-pool'
import { analyse } from './analyse.js'

/*
The Convert screen's listening, run on tSoundKit's worker thread so the
keys and the sound go on while a recording is turned into notes or hits.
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
})

export const convertJobs = jobModule(new URL('jobs.js', import.meta.url), jobs)
