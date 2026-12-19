import path from 'node:path'
import {
  Autosaver as SharedAutosaver,
  saveProblems,
} from '@gfargo/tsoundkit/autosave'
import { hasNotes, serializeSong } from '../song/song.js'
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
recorded. The saving itself is tSoundKit's, shared with tPiano and tDrums;
this ties it to the band.
*/
export class Autosaver {
  private saver: SharedAutosaver
  /**
  Saves made for songs open earlier.
  */
  private earlier = 0
  private readonly unwatch: () => void
  private readonly unwatchLoads: () => void

  constructor(
    private readonly band: Band,
    private readonly options: AutosaveOptions = {}
  ) {
    this.saver = this.start()
    this.unwatch = band.watch(() => {
      this.poke()
    })
    // A song just opened is what's on disk: nothing to save until it changes.
    this.unwatchLoads = band.watchLoads(() => {
      this.earlier += this.saver.saves
      this.saver.stop()
      this.saver = this.start()
    })
  }

  private start(): SharedAutosaver {
    const { band } = this
    return new SharedAutosaver({
      file: () => band.songPath(),
      content: () =>
        hasNotes(band.song) ? serializeSong(band.song) : undefined,
      delay: this.options.delay ?? 1000,
      // What's on disk already needs no save.
      saved: band.file === undefined ? undefined : serializeSong(band.song),
      // A failed save shows until one works; the next change tries again.
      ...saveProblems(band, {
        text: (error) => `Couldn't save: ${error.message}`,
        onSave: (file) => {
          // One quiet word the first time, so it's clear the work is kept.
          if (this.saves === 1 && band.message === undefined) {
            band.say(`Saved ${path.basename(file)} (it saves as you go)`)
          }
        },
      }),
    })
  }

  /**
  How many times it has written the song.
  */
  get saves(): number {
    return this.earlier + this.saver.saves
  }

  /**
  Resolves once no save from the timer is still being written. Those saves
  go to disk in the background, so the sound never waits on it.
  */
  async settled(): Promise<void> {
    await this.saver.settled()
  }

  /**
  Something changed: save within `delay`. Changes come with every key press,
  so the first one starts the timer and the rest ride along with it.
  */
  poke(): void {
    this.saver.change()
  }

  /**
  Save now if the song differs from what was last saved. Returns the file.
  */
  flush(): string | undefined {
    return this.saver.flush()
  }

  /**
  Stop watching, with nothing left pending.
  */
  stop(): void {
    this.saver.stop()
    this.unwatch()
    this.unwatchLoads()
  }
}
