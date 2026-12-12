import { clearTimeout, setTimeout } from 'node:timers'
import path from 'node:path'
import { hasNotes, saveSong, serializeSong } from '../song/song.js'
import type { Band } from './band.js'

export type AutosaveOptions = {
  /**
  How long after a change to save, in milliseconds.
  */
  delay?: number
}

/**
Saves the song a moment after it changes: a loop pass that recorded
something, an undo, a clear, a new tempo or key, a sound edit. It writes to
the same file quitting does, and never makes a file while nothing is
recorded.
*/
export class Autosaver {
  /**
  How many times it has written the song.
  */
  saves = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private last: string | undefined
  private stopped = false
  private readonly unwatch: () => void
  private readonly delay: number

  constructor(
    private readonly band: Band,
    { delay = 1000 }: AutosaveOptions = {}
  ) {
    this.delay = delay
    // What's on disk already needs no save.
    this.last = band.file === undefined ? undefined : serializeSong(band.song)
    this.unwatch = band.watch(() => {
      this.poke()
    })
  }

  /**
  Something changed: save within `delay`. Changes come with every key press,
  so the first one starts the timer and the rest ride along with it.
  */
  poke(): void {
    if (this.stopped || this.timer !== undefined) {
      return
    }

    this.timer = setTimeout(() => {
      this.timer = undefined
      this.flush()
    }, this.delay)
    this.timer.unref()
  }

  /**
  Save now if the song differs from what was last saved. Returns the file.
  */
  flush(): string | undefined {
    const { band } = this
    if (!hasNotes(band.song)) {
      return undefined
    }

    const text = serializeSong(band.song)
    if (text === this.last) {
      return undefined
    }

    const file = band.songPath()
    try {
      saveSong(band.song, file)
    } catch (error) {
      // Saving stops here, so the word stays.
      band.say(`Couldn't save: ${(error as Error).message}`, { stay: true })
      this.stop()
      return undefined
    }

    this.last = text
    this.saves++
    // One quiet word the first time, so it's clear the work is kept.
    if (this.saves === 1 && band.message === undefined) {
      band.say(`Saved ${path.basename(file)} (it saves as you go)`)
    }

    return file
  }

  /**
  Stop watching, with nothing left pending.
  */
  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = undefined
    this.unwatch()
  }
}
