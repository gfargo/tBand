import process from 'node:process'
import test from 'ava'
import { CannotSuspendError, suspendToShell } from '../terminal.js'

const runNow = async (callback: () => Promise<void>) => callback()

test.serial(
  'the first process in a container does not try to suspend',
  async (t) => {
    let ran = false
    await t.throwsAsync(
      suspendToShell(
        async (callback) => {
          ran = true
          return callback()
        },
        { pid: 1 }
      ),
      { instanceOf: CannotSuspendError }
    )
    t.false(ran)
  }
)

test.serial('an orphaned process does not try to suspend', async (t) => {
  await t.throwsAsync(suspendToShell(runNow, { pid: 4242, ppid: 1 }), {
    instanceOf: CannotSuspendError,
  })
})

test.serial('a stop that never happens gives the terminal back', async (t) => {
  const started = Date.now()
  await t.throwsAsync(
    suspendToShell(runNow, {
      pid: 4242,
      ppid: 4241,
      stop() {
        // The kernel dropped SIGTSTP: nothing happens.
      },
    }),
    { instanceOf: CannotSuspendError }
  )
  t.true(Date.now() - started < 1000)
  t.is(process.listenerCount('SIGCONT'), 0)
})

test.serial('a real stop resumes when the shell continues it', async (t) => {
  await t.notThrowsAsync(
    suspendToShell(runNow, {
      pid: 4242,
      ppid: 4241,
      stop() {
        setTimeout(() => {
          process.emit('SIGCONT')
        }, 20)
      },
    })
  )
  t.is(process.listenerCount('SIGCONT'), 0)
})
