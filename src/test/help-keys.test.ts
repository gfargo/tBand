import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { runCli, temporaryFolder } from '@gfargo/tsoundkit/testing'

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

/**
`--help`, run with a settings file that holds `settings` (none: no file).
*/
const helpWith = (
  t: Parameters<typeof temporaryFolder>[1],
  settings?: string
) => {
  const home = temporaryFolder('tband-help-', t)
  if (settings !== undefined) {
    const folder = path.join(home, 'config', 'tband')
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'settings.json'), settings)
  }

  return runCli(bin, ['--help'], { home })
}

test('--help lists the default keys with no settings file', (t) => {
  const { code, stdout } = helpWith(t)
  t.is(code, 0)
  t.regex(stdout, /\. Enter records, Space plays,/v)
  t.notRegex(stdout, /^ {2}! /mv)
})

test('--help lists a key bound with the keys setting', (t) => {
  const { code, stdout, stderr } = helpWith(
    t,
    JSON.stringify({ keys: { record: 'Ctrl+R' } })
  )
  t.is(code, 0)
  t.is(stderr, '')
  t.regex(stdout, /\. Ctrl\+R records, Space plays,/v)
  t.notRegex(stdout, /\. Enter records, Space plays,/v)
  t.notRegex(stdout, /^ {2}! /mv)
})

test('--help with a settings file it cannot read lists the default keys and says why', (t) => {
  const { code, stdout } = helpWith(t, '{"keys": ')
  t.is(code, 0)
  t.regex(stdout, /\. Enter records, Space plays,/v)
  t.regex(
    stdout,
    /^ {2}! .*settings\.json isn't valid JSON, so it was skipped\. This help lists the default keys\.$/mv
  )
})
