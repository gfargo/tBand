import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { delay, inkKey, FakeKeys, FakeScreen } from '@gfargo/tsoundkit/testing'
import { Band } from '../band/band.js'
import type { EngineEvent } from '../engine/engine.js'
import { moveToKey } from '../music/theory.js'
import {
  BAR_TICKS,
  hasNotes,
  MAX_SCENES,
  parseSong,
  sceneAt,
  serializeSong,
  type RecordedEvent,
} from '../song/song.js'
import App, { sceneLabel, scenesFooter } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { APP_KEYS } from '../ui/keys.js'
import { sceneLength, sceneTracks } from '../ui/scenes-panel.js'
import { advance, RATE, tap } from './helpers.js'

const hit = (tick: number, pad: RecordedEvent['pad']): RecordedEvent => ({
  tick,
  length: 0,
  velocity: 0.8,
  pad,
  cycle: -1,
})

const note = (tick: number, notes: number[]): RecordedEvent => ({
  tick,
  length: 48,
  velocity: 0.8,
  notes,
  cycle: -1,
})

/**
A band at 120 BPM (a bar is two seconds) with a one-bar kick in scene 1.
*/
const oneScene = () => {
  const band = new Band(RATE)
  band.setTempo(120)
  band.song.metronome = false
  band.song.loopTicks = BAR_TICKS
  band.looper.addLayer(0, [hit(0, 'kick')])
  return band
}

/**
Scene 1 has a kick, scene 2 a snare; scene 1 plays.
*/
const twoScenes = () => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  band.looper.addLayer(0, [hit(0, 'snare')])
  band.goToScene(0)
  return band
}

const watch = (band: Band) => {
  const heard: Array<{ frame: number; what: string }> = []
  const engine = band.engine as unknown as {
    apply: (event: EngineEvent) => void
  }
  const apply = engine.apply.bind(band.engine)
  engine.apply = (event) => {
    if (event.type === 'hit') {
      heard.push({ frame: band.engine.frame, what: event.pad })
    } else if (event.type === 'click') {
      heard.push({
        frame: band.engine.frame,
        what: event.accent ? 'Click' : 'click',
      })
    }

    apply(event)
  }

  return heard
}

const pads = (heard: ReadonlyArray<{ what: string }>) =>
  heard.map((each) => each.what).filter((what) => !/^click$/iv.test(what))

test('a new song has one scene, and a new scene is as long as the one playing', (t) => {
  const band = oneScene()
  t.is(band.song.scenes.length, 1)
  t.is(band.addScene(false), 1)
  t.is(band.message, 'Added scene 2')
  const added = sceneAt(band.song, 1)!
  t.is(added.loopTicks, BAR_TICKS)
  t.deepEqual(
    added.layers.map((layers) => layers.length),
    [0, 0, 0, 0]
  )
  // The scene playing is still scene 1, with its kick.
  t.is(band.song.scene, 0)
  t.is(band.song.tracks[0]!.layers.length, 1)
})

test('a copy shares nothing with the scene it was copied from', (t) => {
  const band = oneScene()
  band.addScene(true)
  t.is(band.message, 'Copied scene 1 to scene 2')
  band.goToScene(1)
  t.is(band.message, 'Scene 2')
  t.is(band.song.tracks[0]!.layers.length, 1)
  band.song.tracks[0]!.layers[0]!.events[0]!.tick = 96
  band.looper.addLayer(0, [hit(192, 'snare')])
  band.goToScene(0)
  t.deepEqual(
    band.song.tracks[0]!.layers.flatMap((layer) =>
      layer.events.map((event) => [event.tick, event.pad])
    ),
    [[0, 'kick']]
  )
})

test('a song holds up to eight scenes', (t) => {
  const band = oneScene()
  for (let count = 1; count < MAX_SCENES; count++) {
    band.addScene(false)
  }

  t.is(band.song.scenes.length, MAX_SCENES)
  t.is(band.addScene(true), undefined)
  t.is(band.message, 'A song holds up to 8 scenes')
})

test('while the loop plays, the next scene starts on the next bar, from its top', (t) => {
  const band = twoScenes()
  const heard = watch(band)
  band.looper.play()
  advance(band, 0.5)
  band.goToScene(1)
  t.is(band.message, 'Scene 2 starts on the next bar')
  // On screen it counts down the beats to the bar line, 1.51 s away.
  t.is(band.messageAt(), 'Scene 2 starts on the next bar, in 4 beats')
  t.is(band.messageAt(28), 'Scene 2 starts in 4 beats')
  t.is(band.looper.nextScene, 1)
  // Still scene 1 until the bar line.
  advance(band, 1)
  t.is(band.song.scene, 0)
  t.is(band.messageAt(), 'Scene 2 starts on the next bar, in 2 beats')
  advance(band, 2.4)
  t.is(band.song.scene, 1)
  t.is(band.looper.nextScene, undefined)
  // The word that it waits goes once it has started.
  t.is(band.message, undefined)
  t.is(band.messageAt(), undefined)
  t.deepEqual(pads(heard), ['kick', 'snare'])
  // The snare lands on the bar line, two seconds after the kick.
  const kick = heard.find((each) => each.what === 'kick')!.frame
  const snare = heard.find((each) => each.what === 'snare')!.frame
  t.true(Math.abs(snare - kick - 2 * RATE) <= 441)
  band.looper.stop()
})

test('a scene waiting for its bar is a lasting notice: it never fades, and goes once the scene starts, even from under a problem', (t) => {
  const band = twoScenes()
  band.looper.play()
  advance(band, 0.5)
  band.goToScene(1)
  // Lasting: the board has no fade due for it.
  t.is(band.messages.nextChange(), undefined)
  // News waits behind it.
  band.news('tpiano joined in time')
  t.is(band.message, 'Scene 2 starts on the next bar')
  band.problem('No sound: the player stopped', { id: 'sound' })
  advance(band, 3.4)
  t.is(band.looper.nextScene, undefined)
  band.resolve('sound')
  // The wait came down while the problem showed; the news has its turn.
  t.is(band.message, 'tpiano joined in time')
  band.looper.stop()
})

test('the scene change waits for the bar, not the end of a longer loop', (t) => {
  const band = oneScene()
  band.song.loopTicks = BAR_TICKS * 4
  band.addScene(false)
  band.goToScene(1)
  band.looper.addLayer(0, [hit(0, 'snare')])
  band.goToScene(0)
  const heard = watch(band)
  band.looper.play()
  // Into bar 2 of 4.
  advance(band, 2.5)
  band.goToScene(1)
  advance(band, 1.6)
  t.is(band.song.scene, 1)
  t.deepEqual(pads(heard), ['kick', 'snare'])
  const snare = heard.find((each) => each.what === 'snare')!.frame
  const kick = heard.find((each) => each.what === 'kick')!.frame
  t.true(Math.abs(snare - kick - 4 * RATE) <= 441)
  band.looper.stop()
})

test('the click keeps the beat across a scene change', (t) => {
  const band = twoScenes()
  band.song.metronome = true
  const heard = watch(band)
  band.looper.play()
  advance(band, 1.2)
  band.goToScene(1)
  advance(band, 2.2)
  const clicks = heard.filter((each) => /^click$/iv.test(each.what))
  // Four beats in bar 1, then the accent on bar 1 of scene 2, half a
  // second apart throughout.
  t.true(clicks.length >= 6)
  t.deepEqual(
    clicks.map((each) => each.what === 'Click'),
    clicks.map((_, index) => index % 4 === 0)
  )
  for (let index = 1; index < clicks.length; index++) {
    const gap = clicks[index]!.frame - clicks[index - 1]!.frame
    t.true(Math.abs(gap - RATE / 2) <= 441, `beat ${index}`)
  }

  band.looper.stop()
})

test('picking the scene that plays takes back a change that waits', (t) => {
  const band = twoScenes()
  band.looper.play()
  advance(band, 0.2)
  band.goToScene(1)
  band.goToScene(0)
  t.is(band.message, 'Staying on scene 1')
  t.is(band.looper.nextScene, undefined)
  advance(band, 2.2)
  t.is(band.song.scene, 0)
  band.looper.stop()
})

test('stopped, a scene changes right away; stopping plays the next one next', (t) => {
  const band = twoScenes()
  band.goToScene(1)
  t.is(band.song.scene, 1)
  t.is(band.message, 'Scene 2')
  band.looper.play()
  advance(band, 0.3)
  band.goToScene(0)
  band.playStop()
  t.is(band.song.scene, 0)
  t.is(band.looper.nextScene, undefined)
})

test('/ steps through the scenes, and further while one waits', (t) => {
  const band = twoScenes()
  band.addScene(false)
  band.stepScene()
  t.is(band.song.scene, 1)
  band.looper.play()
  advance(band, 0.2)
  band.stepScene()
  t.is(band.looper.nextScene, 2)
  band.stepScene()
  t.is(band.looper.nextScene, 0)
  band.stepScene()
  t.is(band.message, 'Staying on scene 2')
  band.looper.stop()

  const single = oneScene()
  single.stepScene()
  t.regex(single.message ?? '', /one scene/v)
})

test('recording stays in the scene it was recorded in', (t) => {
  const band = twoScenes()
  band.record()
  t.is(band.looper.state, 'overdub')
  advance(band, 0.5)
  band.keyDown('x')
  advance(band, 0.05)
  band.keyUp('x')
  band.goToScene(1)
  advance(band, 1.6)
  t.is(band.song.scene, 1)
  // Recording stops with the change; the take is in scene 1.
  t.is(band.looper.state, 'playing')
  t.is(band.song.tracks[0]!.layers.length, 1)
  t.is(sceneAt(band.song, 0)!.layers[0]!.length, 2)
  band.looper.stop()
})

test('Backspace in one scene leaves the notes recorded in another', (t) => {
  const band = twoScenes()
  const recordHits = (count: number) => {
    band.record()
    for (let each = 0; each < count; each++) {
      advance(band, 0.3)
      tap(band, 'x')
    }

    band.playStop()
  }

  // One hit recorded in scene 2, then two newer ones in scene 1.
  band.goToScene(1)
  recordHits(1)
  band.goToScene(0)
  recordHits(2)
  band.goToScene(1)
  band.undo()
  t.regex(band.message ?? '', /^Took back /v)
  // Scene 2's own notes are used up; its converted layer goes whole.
  band.undo()
  t.is(band.message, 'Took back the last layer')
  band.goToScene(0)
  const { layers } = band.song.tracks[0]!
  t.is(layers.at(-1)!.events.length, 2)
  band.undo()
  t.regex(band.message ?? '', /^Took back /v)
  t.is(layers.at(-1)!.events.length, 1)
  band.undo()
  t.regex(band.message ?? '', /^Took back /v)
  t.is(layers.length, 1)
})

test('a scene with no loop waits for a first note, and the first take can’t be left', (t) => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  band.clearAll()
  t.is(band.message, 'Cleared scene 2; Backspace takes it back')
  t.is(band.song.loopTicks, 0)
  // Scene 1 keeps its loop.
  t.is(sceneAt(band.song, 0)!.loopTicks, BAR_TICKS)
  band.goToScene(0)
  band.looper.play()
  advance(band, 0.3)
  band.goToScene(1)
  advance(band, 2)
  t.is(band.song.scene, 1)
  t.is(band.looper.state, 'armed')
  band.keyDown('x')
  t.is(band.looper.state, 'first')
  band.keyUp('x')
  band.goToScene(0)
  t.is(band.message, 'Close the loop first, then pick a scene')
  band.looper.stop()
})

test('back from an empty scene, the band plays on into a scene with a loop', (t) => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  band.clearAll()
  band.goToScene(0)
  const heard = watch(band)
  band.looper.play()
  advance(band, 0.3)
  band.goToScene(1)
  advance(band, 2)
  t.is(band.looper.state, 'armed')
  band.goToScene(0)
  t.is(band.message, 'Scene 1 starts on the next bar')
  t.true(band.looper.running)
  advance(band, 2)
  t.is(band.song.scene, 0)
  t.is(band.looper.state, 'playing')
  // The kick before the empty scene, and again once scene 1 is back.
  t.deepEqual(pads(heard), ['kick', 'kick'])
  band.looper.stop()
})

test('a note in an empty scene takes back the scene picked to come next', (t) => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  band.clearAll()
  band.goToScene(0)
  band.looper.play()
  advance(band, 0.3)
  band.goToScene(1)
  advance(band, 2)
  band.goToScene(0)
  band.keyDown('x')
  t.is(band.looper.state, 'first')
  t.is(band.looper.nextScene, undefined)
  band.keyUp('x')
  advance(band, 2.5)
  t.is(band.song.scene, 1)
  band.looper.stop()
})

test('armed by the record key, picking a scene with a loop still stops first', (t) => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  band.clearAll()
  band.looper.record(band.heard())
  t.is(band.looper.state, 'armed')
  band.goToScene(0)
  t.is(band.song.scene, 0)
  t.is(band.looper.state, 'stopped')
})

test('deleting a scene asks it to be stopped first when it plays, and Backspace brings it back', (t) => {
  const band = twoScenes()
  band.looper.play()
  t.false(band.deleteScene(0))
  t.is(band.message, 'Scene 1 is playing; stop, or go to another scene, first')
  band.looper.stop()
  t.true(band.deleteScene(0))
  t.is(band.message, 'Deleted scene 1; Backspace brings it back')
  t.is(band.song.scenes.length, 1)
  // Scene 2 took its place.
  t.is(band.song.scene, 0)
  t.is(band.song.tracks[0]!.layers[0]!.events[0]!.pad, 'snare')
  t.false(band.deleteScene(0))
  t.is(band.message, 'A song keeps at least one scene')

  band.undoScene()
  t.is(band.message, 'Scene 1 is back')
  t.is(band.song.scenes.length, 2)
  t.is(band.song.scene, 1)
  t.is(sceneAt(band.song, 0)!.layers[0]![0]!.events[0]!.pad, 'kick')
  t.is(band.song.tracks[0]!.layers[0]!.events[0]!.pad, 'snare')
})

test('Backspace takes back a scene added, unless something was recorded in it', (t) => {
  const band = oneScene()
  band.addScene(true)
  band.addScene(false)
  band.undoScene()
  t.is(band.message, 'Took back scene 3')
  t.is(band.song.scenes.length, 2)
  band.goToScene(1)
  band.looper.addLayer(1, [note(0, [36])])
  band.undoScene()
  t.is(
    band.message,
    'Scene 2 has changed since it was added; delete it to take it away'
  )
  t.is(band.song.scenes.length, 2)
  band.undoScene()
  t.is(band.message, 'No scene change to take back')
})

test('a scene waiting to start follows the scenes as one is deleted', (t) => {
  const band = twoScenes()
  band.addScene(false)
  band.looper.play()
  advance(band, 0.2)
  band.goToScene(2)
  t.true(band.deleteScene(1))
  t.is(band.looper.nextScene, 1)
  band.undoScene()
  t.is(band.looper.nextScene, 2)
  band.looper.stop()
  t.is(band.song.scene, 2)
})

test('a key change moves the notes in every scene', (t) => {
  const band = oneScene()
  band.looper.addLayer(1, [note(0, [48])])
  band.addScene(true)
  const from = band.song.key
  const to = { root: 2, mode: 'major' as const }
  band.setKey(to)
  const moved = moveToKey(48, from, to)
  t.is(band.song.tracks[1]!.layers[0]!.events[0]!.notes![0], moved)
  t.is(sceneAt(band.song, 1)!.layers[1]![0]!.events[0]!.notes![0], moved)
  band.undoKey()
  t.is(sceneAt(band.song, 1)!.layers[1]![0]!.events[0]!.notes![0], 48)
})

test('scenes save with the song and open on the scene that was playing', (t) => {
  const band = twoScenes()
  band.goToScene(1)
  const text = serializeSong(band.song)
  const saved = JSON.parse(text) as {
    scene: number
    scenes: Array<{ loopTicks: number }>
    tracks: Array<{ layers: Array<{ events: RecordedEvent[] }> }>
  }
  t.is(saved.scene, 1)
  t.is(saved.scenes.length, 2)
  // Older versions open the scene that was playing.
  t.is(saved.tracks[0]!.layers[0]!.events[0]!.pad, 'snare')

  const loaded = parseSong(text)
  t.is(loaded.scenes.length, 2)
  t.is(loaded.scene, 1)
  t.is(loaded.loopTicks, BAR_TICKS)
  t.is(loaded.tracks[0]!.layers[0]!.events[0]!.pad, 'snare')
  t.is(sceneAt(loaded, 0)!.layers[0]![0]!.events[0]!.pad, 'kick')
  t.true(hasNotes(loaded))
})

test('a song with one scene saves as before, and older songs open as one scene', (t) => {
  const band = oneScene()
  const saved = JSON.parse(serializeSong(band.song)) as Record<string, unknown>
  t.false('scenes' in saved)
  t.false('scene' in saved)

  const old = parseSong(
    JSON.stringify({
      app: 'tband',
      version: 1,
      loopTicks: BAR_TICKS,
      tracks: [{ layers: [{ events: [hit(0, 'kick')] }] }],
    })
  )
  t.is(old.scenes.length, 1)
  t.is(old.scene, 0)
  t.is(sceneAt(old, 0)!.layers[0]![0]!.events[0]!.pad, 'kick')
})

test('a hand-edited scene list loads as far as it can', (t) => {
  const loaded = parseSong(
    JSON.stringify({
      app: 'tband',
      version: 1,
      scene: 9,
      scenes: [
        { loopTicks: BAR_TICKS, layers: [[{ events: [hit(0, 'kick')] }]] },
        'not a scene',
        { loopTicks: -5, layers: 'none' },
        ...Array.from({ length: 10 }, () => ({ loopTicks: BAR_TICKS })),
      ],
    })
  )
  t.is(loaded.scenes.length, MAX_SCENES)
  t.is(loaded.scene, MAX_SCENES - 1)
  t.is(sceneAt(loaded, 1)!.loopTicks, 0)
  t.deepEqual(
    sceneAt(loaded, 1)!.layers.map((layers) => layers.length),
    [0, 0, 0, 0]
  )
  t.is(sceneAt(loaded, 0)!.layers[0]![0]!.events[0]!.pad, 'kick')
})

test('a song with notes only in another scene still counts as recorded', (t) => {
  const band = oneScene()
  band.addScene(false)
  band.goToScene(1)
  t.true(hasNotes(band.song))
})

test('the loop bar names the scene only when there are several', (t) => {
  const band = oneScene()
  t.is(sceneLabel(band.song, undefined), '')
  band.addScene(false)
  t.is(sceneLabel(band.song, undefined), 'scene 1/2')
  t.is(sceneLabel(band.song, 1), 'scene 1/2 → 2')
})

test('the Scenes screen rows read plainly', (t) => {
  t.is(sceneLength({ loopTicks: 0 }), 'no loop')
  t.is(sceneLength({ loopTicks: BAR_TICKS }), '1 bar')
  t.is(sceneLength({ loopTicks: BAR_TICKS * 4 }), '4 bars')
  t.deepEqual(
    sceneTracks({
      loopTicks: BAR_TICKS,
      layers: [[{ events: [] }, { events: [] }], [], [{ events: [] }], []],
    }),
    ['D2', 'B·', 'C1', 'L·']
  )
})

test("' opens the Scenes screen: Enter adds, copies and picks; Delete asks first; Backspace takes back", (t) => {
  const band = oneScene()
  const controls = new Controls({ band })
  const press = (char: string, flags: Parameters<typeof inkKey>[0] = {}) => {
    controls.handleInput(char, inkKey(flags))
  }

  press("'")
  t.is(controls.getState().view, 'scenes')
  t.is(controls.selectedSceneRow(), 0)
  // Scene 1, + new scene, + copy of scene 1.
  press('', { downArrow: true })
  press('\r', { return: true })
  t.is(band.message, 'Added scene 2')
  t.is(controls.selectedSceneRow(), 1)
  press('', { downArrow: true })
  press('', { downArrow: true })
  press('\r', { return: true })
  t.is(band.message, 'Copied scene 1 to scene 3')
  t.is(controls.selectedSceneRow(), 2)
  press('\r', { return: true })
  t.is(band.song.scene, 2)

  press('', { upArrow: true })
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Press Delete again to delete scene 2')
  press('', { delete: true, eventType: 'press' })
  t.is(band.message, 'Deleted scene 2; Backspace brings it back')
  t.is(band.song.scenes.length, 2)
  press('\u{7F}', { backspace: true })
  t.is(band.message, 'Scene 2 is back')
  t.is(band.song.scenes.length, 3)

  // ← → change nothing here, not the tone.
  const { tone } = band.trackState
  press('', { rightArrow: true })
  t.is(band.trackState.tone, tone)

  // " steps to the next scene from any screen.
  press("'")
  t.is(controls.getState().view, 'play')
  press('"', { shift: true })
  t.is(band.song.scene, 0)
  controls.dispose()
})

test('| clears only the scene that plays, and says so', (t) => {
  const band = twoScenes()
  const controls = new Controls({ band })
  controls.handleInput('|', inkKey({ eventType: 'press' }))
  t.is(
    band.message,
    'Press | again to clear every track and the loop length of scene 1'
  )
  controls.handleInput('|', inkKey({ eventType: 'press' }))
  t.is(band.message, 'Cleared scene 1; Backspace takes it back')
  t.is(sceneAt(band.song, 1)!.layers[0]!.length, 1)
  controls.dispose()
})

test('the scene keys are in the help, and take no key another action has', (t) => {
  const keys = new Set(
    HELP_SECTIONS.flatMap(([, rows]) => rows.map(([key]) => key))
  )
  t.true(keys.has("'"))
  t.true(keys.has('"'))
  t.truthy(APP_KEYS['scenes'])
  t.truthy(APP_KEYS['nextScene'])
  for (const room of [54, 78, 98]) {
    t.true(scenesFooter(room).length <= room, `fits ${room}`)
  }
})

const showScenes = async (columns: number, rows: number) => {
  const screen = new FakeScreen(columns, rows)
  const input = new FakeKeys()
  const band = twoScenes()
  band.addScene(true)
  const app = render(<App band={band} initialView="scenes" />, {
    stdout: screen as unknown as NodeJS.WriteStream,
    stdin: input as unknown as NodeJS.ReadStream,
    stderr: screen as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await delay(50)
  const text = screen.last
  app.unmount()
  return text
}

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [56, 18],
] as const) {
  test.serial(`the Scenes screen fits ${columns} by ${rows}`, async (t) => {
    const text = await showScenes(columns, rows)
    const lines = text.split('\n')
    t.true(lines.length <= rows)
    t.true(lines.every((line) => [...line].length <= columns))
    t.regex(text, /Scenes 3 scenes, on scene 1/v)
    t.regex(text, /1 {2}current {2}1 bar {5}D1/v)
    t.regex(text, /\+ new scene/v)
    t.regex(text, /scene 1\/3/v)
    t.regex(text, /Delete remove/v)
  })
}
