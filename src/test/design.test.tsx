import test from 'ava'
import { syncPart } from '@gfargo/tsoundkit/sync'
import { Box, render } from 'ink'
import { render as renderTest } from 'ink-testing-library'
import React from 'react'
import { Band } from '../band/band.js'
import { BAR_TICKS, type RecordedEvent } from '../song/song.js'
import App, { layersFooter, loopHints, MIN_COLUMNS } from '../ui/app.js'
import type { ConvertItem } from '../convert/converter.js'
import ConvertPanel, { convertValue } from '../ui/convert-panel.js'
import { fitText } from '../ui/fit.js'
import Header, {
  fitParts,
  headerParts,
  lineWidth,
  type HeaderInfo,
} from '../ui/header.js'
import Keyboard, { fitLabels } from '../ui/keyboard.js'
import { RATE } from './helpers.js'
import { Keys, Screen } from './terminal.js'

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const show = async (
  band: Band,
  columns: number,
  rows: number,
  keys: string[] = []
) => {
  const screen = new Screen(columns, rows)
  const input = new Keys()
  const app = render(<App band={band} />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: input as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await wait(50)
  for (const key of keys) {
    input.press(key)
    // eslint-disable-next-line no-await-in-loop
    await wait(30)
  }

  const text = screen.last
  app.unmount()
  return text
}

const SIZES = [
  [120, 30],
  [80, 24],
  [60, 20],
  [56, 18],
] as const

const info: HeaderInfo = {
  state: 'stopped',
  tempo: 96,
  songKey: 'C minor',
  scale: 'pentatonic',
  quantize: '1/16',
  metronome: true,
  sound: { player: 'pacat' },
}

const headerText = (props: HeaderInfo, width: number) => {
  const { lastFrame, unmount } = renderTest(<Header {...props} width={width} />)
  const text = lastFrame() ?? ''
  unmount()
  return text
}

test('the header shows only what is unusual, and drops whole parts', (t) => {
  // A working player, the usual grid and no click say nothing.
  t.is(
    headerText({ ...info, metronome: false }, 118),
    'tBand  ■ stopped  96 BPM  C minor pentatonic'
  )
  t.is(
    headerText({ ...info, quantize: '1/8' }, 118),
    'tBand  ■ stopped  96 BPM  C minor pentatonic  q 1/8  click'
  )
  t.is(
    headerText({ ...info, quantize: '1/8' }, 54),
    'tBand  ■ stopped  96 BPM  C minor pentatonic  q 1/8'
  )
  t.is(headerText(info, 44), 'tBand  ■ stopped  96 BPM  C minor pentatonic')
  // Then the scale, keeping the key.
  t.is(headerText(info, 40), 'tBand  ■ stopped  96 BPM  C minor')
})

test('a sound problem is never dropped, and the tFx link drops first', (t) => {
  const off = { ...info, sound: { off: true } }
  t.regex(headerText(off, 118), /sound: off/v)
  t.regex(headerText(off, MIN_COLUMNS - 2), /sound: off|no sound/v)
  t.regex(headerText({ ...info, sound: { noPlayer: true } }, 80), /no player/v)
  t.regex(
    headerText({ ...info, sound: { failed: true } }, 80),
    /sound: failed/v
  )
  t.regex(
    headerText({ ...info, sound: { failed: true } }, MIN_COLUMNS - 2),
    /failed/v
  )
  const linked = {
    ...info,
    fx: { type: 'state', strip: 'tband', look: 'Dub', delay: 0 } as const,
  }
  t.regex(headerText(linked, 118), /→ tFx/v)
  t.notRegex(headerText(linked, 50), /tFx/v)
})

test('no header part is ever cut off mid-word', (t) => {
  const states = ['stopped', 'armed', 'first', 'playing', 'overdub'] as const
  for (const state of states) {
    for (let width = MIN_COLUMNS - 2; width <= 120; width++) {
      const parts = fitParts(headerParts({ ...info, state }), width)
      t.true(lineWidth(parts) <= width, `${state} at ${width}`)
      const text = headerText({ ...info, state }, width)
      t.true(text.includes('96 BPM'), `tempo at ${width}`)
      t.true(text.includes('C minor'), `key at ${width}`)
      t.false(text.includes('…'), `nothing cut at ${width}`)
    }
  }
})

test('arming says so in a word: the loop line says what it waits for', (t) => {
  const parts = headerParts({ ...info, state: 'armed' })
  t.is(parts[1]!.text, '◌ armed')
})

test('with --sync, who leads outlasts the scale', (t) => {
  const sync = () =>
    syncPart(
      { role: 'follower', apps: ['tdrums', 'tband'] },
      { self: 'tband', drop: 3, shorten: 4 }
    )
  const narrow = headerText({ ...info, sync }, MIN_COLUMNS - 2)
  t.regex(narrow, /96 BPM {2}sync: following {2}C minor$/v)
  const wide = headerText({ ...info, sync }, 100)
  t.regex(wide, /sync: following tdrums {2}C minor pentatonic/v)
})

test('out of time is a problem in the header: never dropped, at any width', (t) => {
  const sync = () =>
    syncPart(
      { role: 'follower', apps: ['tdrums', 'tband'] },
      { self: 'tband', inTime: false, drop: 3, shorten: 4 }
    )
  t.true(
    headerParts({ ...info, sync }).find((part) => part.problem)?.text ===
      'sync: out of time'
  )
  for (let width = MIN_COLUMNS - 2; width <= 120; width++) {
    const text = headerText({ ...info, sync }, width)
    t.regex(text, /sync: (?:out of time|drift)/v, `at ${width}`)
  }
})

test('the loop line says as much as fits, in whole sentences', (t) => {
  const armed = { state: 'armed' as const, recordedBars: () => 1 }
  t.is(
    fitText(loopHints(armed, 0, { scene: '', sceneIndex: 0 }), 98),
    "Waiting for your first note. The loop starts there, or on the beat if you're close."
  )
  t.is(
    fitText(loopHints(armed, 0, { scene: '', sceneIndex: 0 }), 78),
    'Waiting for your first note. The loop starts there.'
  )
  t.is(
    fitText(loopHints(armed, 0, { scene: '', sceneIndex: 0 }), 54),
    'Waiting for your first note. The loop starts there.'
  )
  t.is(
    fitText(
      loopHints(armed, 0, { scene: '', sceneIndex: 0, synced: true }),
      54
    ),
    'Waiting for your first note.'
  )
  const stopped = { state: 'stopped' as const, recordedBars: () => 0 }
  t.is(
    fitText(loopHints(stopped, 0, { scene: 'scene 2/2', sceneIndex: 1 }), 54),
    'Scene 2 has no loop yet. Enter records.'
  )
  const first = { state: 'first' as const, recordedBars: () => 3 }
  t.is(
    fitText(loopHints(first, 0, { scene: '', sceneIndex: 0 }), 40),
    'Recording the first loop: bar 3.'
  )
})

for (const [columns, rows] of SIZES) {
  test.serial(
    `armed at ${columns} by ${rows}, the top two lines end in whole words`,
    async (t) => {
      const band = new Band(RATE)
      const text = await show(band, columns, rows, ['\r'])
      const [header, loop] = text.split('\n', 2)
      t.false(header!.includes('…'))
      t.false(loop!.includes('…'))
      t.regex(header!, /◌ armed {2}96 BPM/v)
      t.regex(loop!, /^ Waiting for your first note\./v)
    }
  )
}

test('chord numerals shorten the same way across a row', (t) => {
  const row = ['Isus', 'IIsus', 'IIIsus', 'IVsus', 'Vsus', 'VIsus', 'VIIsus']
  t.deepEqual(fitLabels(row, 6), row)
  t.deepEqual(fitLabels(row, 5), [
    'Is4',
    'IIs4',
    'IIIs4',
    'IVs4',
    'Vs4',
    'VIs4',
    'VIIs4',
  ])
  t.deepEqual(fitLabels(row, 4), [
    'Is',
    'IIs',
    'IIIs',
    'IVs',
    'Vs',
    'VIs',
    'VIIs',
  ])
  t.deepEqual(fitLabels(['i7', 'ii°7'], 3), ['i7', 'ii°7'])
})

const keysText = (band: Band, width: number, tall = false) => {
  const { lastFrame, unmount } = renderTest(
    <Keyboard band={band} width={width} tall={tall} />
  )
  const text = lastFrame() ?? ''
  unmount()
  return text
}

test('the narrowest drum keys name each pad in whole letters', (t) => {
  const band = new Band(RATE)
  const narrow = keysText(band, 54)
  for (const name of ['Kick', 'Snr', 'Crsh', 'LTom', 'MTom', 'HTom', 'Open']) {
    t.true(narrow.includes(name), `shows ${name}`)
  }

  for (const cut of ['Cras', 'Snar', 'LoTo', 'MdTo', 'HiTo']) {
    t.false(narrow.includes(cut), `no ${cut}`)
  }

  const wider = keysText(band, 58)
  for (const name of ['Snare', 'Crash', 'LoTom', 'MdTom', 'HiTom']) {
    t.true(wider.includes(name), `shows ${name} at 58`)
  }
})

test('the sus chords read the same way across their row', (t) => {
  const band = new Band(RATE)
  band.selectTrack(2)
  t.regex(keysText(band, 58), /Q Is4 +W IIs4 +E IIIs4/v)
  t.regex(keysText(band, 54), /Q Is +W IIs +E IIIs +R IVs/v)
})

test('an empty track’s Layers footer offers only what works', (t) => {
  t.is(layersFooter(78, true), 'Tab screen  Esc back')
  t.regex(layersFooter(78), /Enter mute/v)
})

for (const [columns, rows] of SIZES) {
  test.serial(
    `an empty Layers screen says it all at ${columns} by ${rows}`,
    async (t) => {
      const band = new Band(RATE)
      const text = await show(band, columns, rows, [';'])
      const lines = text.split('\n')
      t.true(lines.length <= rows)
      t.false(text.includes('…'))
      t.regex(text.replaceAll(/\s+/gv, ' '), /Each pass you record is a layer/v)
      t.is(text.trimEnd().split('\n').at(-1)!.trim(), 'Tab screen  Esc back')
    }
  )
}

const hit = (tick: number): RecordedEvent => ({
  tick,
  length: 0,
  velocity: 0.8,
  pad: 'kick',
  cycle: -1,
})

test.serial('a layer’s lane has whole cells to a bar', async (t) => {
  const band = new Band(RATE)
  band.song.loopTicks = 2 * BAR_TICKS
  // A kick on every beat of two bars.
  band.looper.addLayer(
    0,
    Array.from({ length: 8 }, (_, beat) => hit(beat * 96))
  )
  const text = await show(band, 56, 18, [';'])
  const row = text.split('\n').find((line) => line.includes('8 hits'))!
  // 32 cells, four to a beat: every kick lands on a beat's first cell. The
  // size column is no wider than "8 hits", leaving the lane room for that.
  t.regex(row, /8 hits (?:•···){8}$/v)
})

test('Convert values lose their hints before they are cut', (t) => {
  const go = 'press Enter to record, then convert (onto Drums)'
  t.is(convertValue(go, 60), go)
  t.is(convertValue(go, 43), 'Enter to record, then convert (onto Drums)')
  t.is(convertValue(go, 39), 'Enter to record, then convert')
  const from = 'microphone (ffmpeg)  (1/9, ← → for more)'
  t.is(convertValue(from, 40), from)
  t.is(convertValue(from, 39), 'microphone (ffmpeg)  (1/9)')
})

test('the Convert screen cuts no value at the smallest size', (t) => {
  const items: ConvertItem[] = [
    {
      id: 'source',
      label: 'From',
      value: 'microphone (ffmpeg)  (1/9, ← → for more)',
    },
    {
      id: 'go',
      label: 'Go',
      value: 'press Enter to record, then convert (onto Drums)',
    },
  ]
  const { lastFrame, unmount } = renderTest(
    <Box width={54}>
      <ConvertPanel
        items={items}
        selected={0}
        status={undefined}
        busy={false}
        width={54}
      />
    </Box>
  )
  const text = lastFrame() ?? ''
  unmount()
  t.false(text.includes('…'))
  t.regex(text, /From {9}microphone \(ffmpeg\) {2}\(1\/9\)$/mv)
  t.regex(text, /Go {11}Enter to record, then convert$/mv)
})
