import fs from 'node:fs'
import path from 'node:path'
import { writeNewFile } from '@gfargo/tsoundkit/midi'
import { homeShort } from '@gfargo/tsoundkit/text'
import {
  exportProgressText,
  exportWav,
  nothingSavedText,
  wavLengthProblem,
} from '@gfargo/tsoundkit/wav-export'
import { bounceSeconds, bounceSlices, songToMidi } from '../song/export.js'
import type { Band } from './band.js'

/**
What the band's exports need of it: its song, its rate, its message line
and whether a bounce is rendering.
*/
type Exporting = Pick<Band, 'song' | 'sampleRate' | 'say' | 'bouncing'>

/**
Write the loop as a MIDI file. A file already there is kept: the new one
gets a number on the end instead.
*/
export const exportMidi = (
  band: Exporting,
  file: string,
  passes = 1
): string => {
  const directory = path.dirname(file)
  fs.mkdirSync(directory, { recursive: true })
  const written = writeNewFile(
    directory,
    path.basename(file, '.mid'),
    '.mid',
    songToMidi(band.song, passes)
  )
  band.say(`Wrote ${path.basename(written)}`)
  return written
}

/**
The 9 key: write the scene playing as a MIDI file and a WAV, side by side,
named `base` with .mid and .wav. A name already taken gets a number on the
end, for both.
*/
export const exportScene = async (
  band: Exporting & Pick<Band, 'exportMidi' | 'bounceWav'>,
  base: string
): Promise<void> => {
  if (band.song.loopTicks === 0) {
    band.say('Record a loop first, then 9 exports it')
    return
  }

  if (band.bouncing) {
    band.say('Already exporting')
    return
  }

  let midi: string
  try {
    midi = band.exportMidi(`${base}.mid`)
  } catch (error) {
    band.say(`Couldn't export: ${(error as Error).message}`)
    return
  }

  const wav = await band.bounceWav(`${midi.slice(0, -'.mid'.length)}.wav`)
  if (wav === undefined) {
    return
  }

  const scene =
    band.song.scenes.length > 1 ? `scene ${band.song.scene + 1} as ` : ''
  band.say(
    `Exported ${scene}${path.basename(midi)} and .wav to ${homeShort(path.dirname(midi))}`
  )
}

/**
Render the loop to a WAV file a slice at a time, so the band keeps playing
and the screen keeps moving while it works.
*/
export const bounceWav = async (
  band: Exporting,
  file: string,
  passes = 2
): Promise<string | undefined> => {
  if (band.bouncing) {
    band.say('Already bouncing')
    return undefined
  }

  const tooLong = wavLengthProblem(bounceSeconds(band.song, passes))
  if (tooLong !== undefined) {
    band.say(nothingSavedText(tooLong))
    return undefined
  }

  band.bouncing = true
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // Written in slices and atomically: a crash never leaves half a file.
    await exportWav(
      file,
      bounceSlices(band.song, band.sampleRate, { passes }),
      {
        sampleRate: band.sampleRate,
        seconds: bounceSeconds(band.song, passes),
        // A file that's there is never written over.
        replace: false,
        onProgress(fraction) {
          band.say(exportProgressText(path.basename(file), fraction), {
            stay: true,
          })
        },
      }
    )
    band.say(`Wrote ${path.basename(file)}`)
    return file
  } catch (error) {
    band.say(nothingSavedText(error))
    return undefined
  } finally {
    band.bouncing = false
  }
}
