import process from 'node:process'

/**
True when the user asked for no color (https://no-color.org): `NO_COLOR` is
set to anything but an empty string. Bold, dim and inverse still work.
*/
export const noColor =
  process.env['NO_COLOR'] !== undefined && process.env['NO_COLOR'] !== ''

/**
Ink's `suspendTerminal`, from `useApp()`.
*/
export type SuspendTerminal = (callback: () => Promise<void>) => Promise<void>

/**
Thrown when the shell can't take the terminal: there is no job control.
*/
export class CannotSuspendError extends Error {
  constructor() {
    super("Can't suspend here")
    this.name = 'CannotSuspendError'
  }
}

/**
How long to wait for the process to stop before deciding it can't: with no
job control (run with `exec`, as a container's first process, or orphaned
from its shell) the kernel drops SIGTSTP and nothing ever continues it.
*/
const STOP_WAIT_MS = 250

/**
Hand the terminal back to the shell, as Ctrl+Z does in any other program, and
take it back after `fg`. Ink leaves the alternate screen and raw mode before
the process stops and restores both, with a full redraw, when it continues.
Windows has no job control, so this does nothing there. Throws
`CannotSuspendError` when the process can't be stopped, after taking the
terminal back.
*/
export const suspendToShell = async (
  suspendTerminal: SuspendTerminal,
  {
    pid = process.pid,
    ppid = process.ppid,
    stop = () => {
      process.kill(process.pid, 'SIGTSTP')
    },
  }: { pid?: number; ppid?: number; stop?: () => void } = {}
): Promise<void> => {
  if (process.platform === 'win32') {
    return
  }

  // The first process in a container, or one whose shell has gone, has no
  // shell to hand the terminal to.
  if (pid === 1 || ppid === 1) {
    throw new CannotSuspendError()
  }

  let stopped = true
  await suspendTerminal(
    async () =>
      new Promise<void>((resolve) => {
        // Ink lets go of stdin while suspended, so keep the process alive
        // until the shell continues it.
        const keepAlive = setInterval(() => {
          // Nothing to do; the timer only holds the event loop open.
        }, 60_000)
        const finish = () => {
          clearInterval(keepAlive)
          clearTimeout(check)
          process.off('SIGCONT', finish)
          resolve()
        }

        const sentAt = Date.now()
        // A stopped process runs no timers, so this only fires on time when
        // the stop never happened. After a real stop and `fg` it fires late,
        // next to SIGCONT.
        const check = setTimeout(() => {
          setImmediate(() => {
            if (Date.now() - sentAt >= STOP_WAIT_MS * 4) {
              return
            }

            stopped = false
            finish()
          })
        }, STOP_WAIT_MS)
        process.once('SIGCONT', finish)
        stop()
      })
  )
  if (!stopped) {
    throw new CannotSuspendError()
  }
}
