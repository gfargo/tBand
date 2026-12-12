/**
 Turns raw terminal key events into key down / key up. Shared with tPiano.
 
 Terminals that speak the kitty keyboard protocol (kitty, Ghostty, WezTerm,
 iTerm2, Alacritty, foot, Windows Terminal, VS Code, ...) report press,
 repeat and release events, which Ink 6.7+ passes through as
 `key.eventType`. Everything else only sends a character when a key goes
 down, followed by the OS auto-repeat while it is held. For those terminals
 the release is estimated: a key counts as held while auto-repeat keeps
 arriving, and as released once it stops.
 */

export type KeyEventType = 'press' | 'repeat' | 'release'

export type InputMode = 'unknown' | 'native' | 'estimated'

export type TrackerTimers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

export type KeyTrackerOptions = {
  onDown: (key: string) => void
  onUp: (key: string) => void
  now?: () => number
  timers?: TrackerTimers
  /**
  How long a key counts as held after its first character (covers the OS delay before auto-repeat starts).
  */
  firstHoldMs?: number
  /**
  How long a key counts as held after each auto-repeat character.
  */
  repeatHoldMs?: number
  /**
  Characters closer together than this are auto-repeat, not a new strike.
  */
  repeatGapMs?: number
}

const defaultTimers: TrackerTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
}

export class KeyTracker {
  private readonly held = new Set<string>()
  private readonly timers = new Map<string, unknown>()
  private readonly lastSeen = new Map<string, number>()
  private readonly options: Required<KeyTrackerOptions>

  mode: InputMode = 'unknown'

  constructor(options: KeyTrackerOptions) {
    this.options = {
      now: () => Date.now(),
      timers: defaultTimers,
      firstHoldMs: 550,
      repeatHoldMs: 120,
      repeatGapMs: 80,
      ...options,
    }
  }

  isHeld(key: string): boolean {
    return this.held.has(key)
  }

  /**
   Feed one key event. `type` is Ink's `key.eventType`, which is only set
   when the kitty keyboard protocol is active.
   */
  handle(key: string, type: KeyEventType | undefined): void {
    if (type === undefined) {
      if (this.mode === 'unknown') {
        this.mode = 'estimated'
      }

      this.handleEstimated(key)
      return
    }

    if (this.mode !== 'native') {
      // The protocol switched on after startup detection; drop any estimates.
      this.clearTimers()
      this.mode = 'native'
    }

    if (type === 'release') {
      this.up(key)
    } else if (type === 'press') {
      // A press for a key that still looks held means its release was lost
      // (focus moved away, or the app was suspended): strike it again
      // instead of ignoring it.
      if (this.held.has(key)) {
        this.up(key)
      }

      this.down(key)
    } else if (!this.held.has(key)) {
      this.down(key)
    }
    // A 'repeat' for a key that is already down changes nothing.
  }

  /**
  Record that the terminal sent a key without an event type, which means it
  can't report key releases.
  */
  noteLegacyInput(): void {
    if (this.mode === 'unknown') {
      this.mode = 'estimated'
    }
  }

  /**
  Release every held key, e.g. on exit or when the user hits panic.
  */
  releaseAll(): void {
    for (const key of this.held) {
      this.up(key)
    }
  }

  dispose(): void {
    this.clearTimers()
  }

  private handleEstimated(key: string): void {
    const { now, timers, firstHoldMs, repeatHoldMs, repeatGapMs } = this.options
    const time = now()
    const gap = time - (this.lastSeen.get(key) ?? -Infinity)
    this.lastSeen.set(key, time)

    const isAutoRepeat = this.held.has(key) && gap < repeatGapMs
    if (!isAutoRepeat) {
      // A fresh strike, even if the key still looked held: play it again.
      if (this.held.has(key)) {
        this.up(key)
      }

      this.down(key)
    }

    const existing = this.timers.get(key)
    if (existing !== undefined) {
      timers.clear(existing)
    }

    this.timers.set(
      key,
      timers.set(
        () => {
          this.timers.delete(key)
          this.up(key)
        },
        isAutoRepeat ? repeatHoldMs : firstHoldMs
      )
    )
  }

  private down(key: string): void {
    if (this.held.has(key)) {
      return
    }

    this.held.add(key)
    this.options.onDown(key)
  }

  private up(key: string): void {
    const timer = this.timers.get(key)
    if (timer !== undefined) {
      this.options.timers.clear(timer)
      this.timers.delete(key)
    }

    if (!this.held.delete(key)) {
      return
    }

    this.options.onUp(key)
  }

  private clearTimers(): void {
    for (const timer of this.timers.values()) {
      this.options.timers.clear(timer)
    }

    this.timers.clear()
  }
}
