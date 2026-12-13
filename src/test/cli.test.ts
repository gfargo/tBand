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
  ['--key', 'H major'],
  ['--scale', 'blues'],
  ['--undo', '-1'],
  ['--quantize', '1/3'],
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

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin.js')

const runBin = (...flags: string[]) =>
  spawnSync(process.execPath, [bin, ...flags], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: '/nonexistent-tband-test' },
  })

for (const flags of [[], ['--song', 'x'], ['--song', 'export'], ['-t=120']]) {
  test(`tband ${flags.join(' ')} without a terminal says it needs one`, (t) => {
    const result = runBin(...flags)
    t.is(result.status, 1)
    t.is(result.stderr, 'tband needs an interactive terminal\n')
  })
}

test('help, version and kits work without a terminal', (t) => {
  t.regex(runBin('--help').stdout, /Usage/v)
  t.is(runBin('--version').status, 0)
  const kits = runBin('kits')
  t.is(kits.status, 0)
  t.regex(kits.stdout, /drums:/v)
})

test('export and convert run without a terminal', (t) => {
  t.regex(
    runBin('export', 'out.wav', '--song', 'never-saved').stderr,
    /^There's no saved song/v
  )
  t.regex(runBin('convert').stderr, /^Name a WAV file/v)
})
