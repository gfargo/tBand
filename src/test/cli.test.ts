import { spawnSync } from 'node:child_process'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '../cli.js')

const run = (...flags: string[]) =>
  spawnSync(process.execPath, [cli, ...flags], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
  })

for (const [flag, value] of [
  ['--tempo', 'abc'],
  ['--tempo', '20'],
  ['--latency', '-1'],
  ['--mic-latency', 'abc'],
  ['--mic-latency', '3'],
  ['--passes', 'abc'],
  ['--passes', '0'],
  ['--passes', '1.5'],
  ['--output', 'bogus'],
  ['--view', 'mixer'],
]) {
  test(`${flag} ${value} is refused with a clear message`, (t) => {
    const result = run('export', 'out.wav', flag!, value!)
    t.is(result.status, 1)
    t.regex(result.stderr, new RegExp(`^${flag} must be`, 'v'))
  })
}

test('export names a song that was never saved', (t) => {
  const result = run('export', 'out.wav', '--song', 'never-saved')
  t.is(result.status, 1)
  t.regex(result.stderr, /^There's no saved song called never-saved/v)
})
