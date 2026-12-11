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
Hand the terminal back to the shell, as Ctrl+Z does in any other program, and
take it back after `fg`. Ink leaves the alternate screen and raw mode before
the process stops and restores both, with a full redraw, when it continues.
Windows has no job control, so this does nothing there.
*/
export const suspendToShell = async (
  suspendTerminal: SuspendTerminal
): Promise<void> => {
  if (process.platform === 'win32') {
    return
  }

  await suspendTerminal(
    async () =>
      new Promise<void>((resolve) => {
        // Ink lets go of stdin while suspended, so keep the process alive
        // until the shell continues it.
        const keepAlive = setInterval(() => {
          // Nothing to do; the timer only holds the event loop open.
        }, 60_000)
        process.once('SIGCONT', () => {
          clearInterval(keepAlive)
          resolve()
        })
        process.kill(process.pid, 'SIGTSTP')
      })
  )
}
