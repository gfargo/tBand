import { EventEmitter } from 'node:events'
import type { Key } from 'ink'

/**
A fake terminal screen for Ink: keeps the last frame drawn.
*/
export class Screen extends EventEmitter {
  isTTY = true
  last = ''
  constructor(
    readonly columns: number,
    readonly rows: number
  ) {
    super()
  }

  write = (frame: string): boolean => {
    this.last = frame
    return true
  }
}

/**
A fake keyboard for Ink: `press` sends what a key would.
*/
export class Keys extends EventEmitter {
  isTTY = true
  private pending: string | undefined
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  // Ink reads until the stream returns null, as Node's streams do.
  // eslint-disable-next-line @typescript-eslint/no-restricted-types
  read = (): string | null => {
    const data = this.pending
    this.pending = undefined
    return data ?? null
  }

  press(data: string): void {
    this.pending = data
    this.emit('readable')
  }
}

/**
A key as Ink reports it: every flag off but the ones given.
*/
export const inkKey = (flags: Partial<Key> = {}): Key => ({
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
  ...flags,
})
