import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { setReportsKeyText } from '@gfargo/tsoundkit/keys'
import { Autosaver } from '../band/autosave.js'
import { Band } from '../band/band.js'
import {
  filterSongs,
  savedAgo,
  savedSongs,
  type SongEntry,
} from '../song/browser.js'
import {
  BAR_TICKS,
  loadSong,
  newSong,
  saveSong,
  songFile,
  listSongs,
  songsDirectory,
  type Song,
} from '../song/song.js'
import App, { MIN_COLUMNS, typingFooter } from '../ui/app.js'
import { Controls, typedText } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import SongPanel, { cellWidth, nameRuns } from '../ui/song-panel.js'
import { exportBase, SONG_ITEMS, songCounter } from '../ui/song-items.js'
import { RATE } from './helpers.js'
import { inkKey } from './terminal.js'

const recorded = (name: string): Song => {
  const song = { ...newSong(), name, loopTicks: BAR_TICKS }
  song.tracks[0]!.layers = [
    { events: [{ tick: 0, length: 0, velocity: 0.8, pad: 'kick', cycle: -1 }] },
  ]
  return song
}

/**
Run `body` with a config folder of its own.
*/
const withConfig = <T,>(body: () => T): T => {
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = fs.mkdtempSync(
    path.join(os.tmpdir(), 'tband-browser-')
  )
  try {
    return body()
  } finally {
    if (before === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = before
    }
  }
}

/**
Save songs with the given names, the first the newest, an hour apart.
*/
const saveSongs = (...names: string[]) => {
  const now = Date.now() / 1000
  for (const [index, name] of names.entries()) {
    const file = songFile(name)
    saveSong(recorded(name), file)
    const time = now - index * 3600
    fs.utimesSync(file, time, time)
  }
}

const entry = (name: string, modified = 0): SongEntry => ({
  file: `/songs/${name}.json`,
  name,
  modified,
  bars: 1,
})

const names = (entries: readonly SongEntry[], filter: string) =>
  filterSongs(entries, filter).map((match) => match.entry.name)

const press = (controls: Controls, input: string, flags = {}) => {
  controls.handleInput(input, inkKey(flags))
}

const type = (controls: Controls, text: string) => {
  for (const char of text) {
    const upper = char !== char.toLowerCase()
    press(controls, char, { shift: upper })
  }
}

/**
Controls on the Song screen with the given item chosen.
*/
const onItem = (band: Band, label: string) => {
  const controls = new Controls({ band, initialView: 'song' })
  controls.set({
    songItem: SONG_ITEMS.findIndex((item) => item.label === label),
  })
  return controls
}

test('the filter matches letters in order, any case, every word', (t) => {
  const songs = [
    entry('Night drive'),
    entry('Bassline idea'),
    entry('Night bus'),
    entry('Sunday chords'),
  ]
  t.deepEqual(names(songs, ''), [
    'Night drive',
    'Bassline idea',
    'Night bus',
    'Sunday chords',
  ])
  t.deepEqual(names(songs, 'NIGHT'), ['Night drive', 'Night bus'])
  t.deepEqual(names(songs, 'nt bs'), ['Night bus'])
  t.deepEqual(names(songs, 'xyz'), [])
  // Letters with others between them still match.
  t.deepEqual(names(songs, 'sdc'), ['Sunday chords'])
})

test('names that hold the words as typed come before looser matches', (t) => {
  const songs = [entry('Bassline idea'), entry('Basic idea')]
  // "Bassline idea" holds b-a-s-i only spread out; "Basic idea" holds it.
  t.deepEqual(names(songs, 'basi'), ['Basic idea', 'Bassline idea'])
})

test('a match says which letters matched', (t) => {
  const [match] = filterSongs([entry('Night bus')], 'nt b')
  t.deepEqual(match!.positions, [0, 4, 6])
})

test('a match counts an accented letter or an emoji as one character', (t) => {
  const [match] = filterSongs([entry('Mañana Ünïcödé 🎸 groove')], 'groov')
  t.deepEqual(match!.positions, [17, 18, 19, 20, 21])
  // An accent typed or saved either way is the same letter.
  const [cafe] = filterSongs([entry('Cafe\u{301} noir')], 'caf\u{E9}')
  t.deepEqual(cafe!.positions, [0, 1, 2, 3])
  t.deepEqual(filterSongs([entry('ÜBER')], 'über')[0]!.positions, [0, 1, 2, 3])
})

test('saved songs are listed newest first, with their name and length', (t) => {
  withConfig(() => {
    saveSongs('Newer', 'Older')
    fs.writeFileSync(path.join(songsDirectory(), 'broken.json'), '{nope')
    fs.utimesSync(path.join(songsDirectory(), 'broken.json'), 0, 0)
    const songs = savedSongs()
    t.deepEqual(
      songs.map((song) => song.name),
      ['Newer', 'Older', 'broken']
    )
    t.is(songs[0]!.bars, 1)
    t.true(songs[2]!.broken)
  })
})

test('times read short', (t) => {
  const now = Date.UTC(2026, 11, 13, 12)
  t.is(savedAgo(now - 20_000, now), 'just now')
  t.is(savedAgo(now - 5 * 60_000, now), '5 min ago')
  t.is(savedAgo(now - 3 * 3_600_000, now), '3 h ago')
  t.is(savedAgo(now - 30 * 3_600_000, now), 'yesterday')
  t.is(savedAgo(now - 4 * 86_400_000, now), '4 d ago')
  t.regex(savedAgo(now - 30 * 86_400_000, now), /^2026-11-1\d$/v)
})

test('renaming a saved jam moves its file, and autosave follows it', (t) => {
  withConfig(() => {
    const band = new Band(RATE, recorded('Jam 2026-12-13 101010'))
    const autosaver = new Autosaver(band, { delay: 60_000 })
    try {
      const old = autosaver.flush()!
      t.true(fs.existsSync(old))

      t.true(band.rename('  Late   bus '))
      t.is(band.song.name, 'Late bus')
      t.is(
        band.message,
        'Renamed Jam 2026-12-13 101010 to Late bus (late-bus.json)'
      )
      t.false(fs.existsSync(old))
      t.is(loadSong(songFile('Late bus')).name, 'Late bus')
      t.is(band.songPath(), songFile('Late bus'))

      // New notes save to the new file, and the old one stays gone.
      band.looper.addLayer(0, [
        { tick: 96, length: 0, velocity: 0.8, pad: 'snare', cycle: -1 },
      ])
      t.is(autosaver.flush(), songFile('Late bus'))
      t.is(loadSong(songFile('Late bus')).tracks[0]!.layers.length, 2)
      t.false(fs.existsSync(old))
    } finally {
      autosaver.stop()
    }
  })
})

test('renaming never writes over another song', (t) => {
  withConfig(() => {
    saveSongs('Night bus')
    const before = fs.readFileSync(songFile('Night bus'), 'utf8')
    const band = new Band(RATE, recorded('Mine'))
    band.file = band.save()

    // "night BUS" saves to night-bus.json too.
    t.false(band.rename('night BUS'))
    t.is(
      band.message,
      "There's already a song saved as night-bus.json; pick another name"
    )
    t.is(band.song.name, 'Mine')
    t.is(band.file, songFile('Mine'))
    t.is(fs.readFileSync(songFile('Night bus'), 'utf8'), before)
    t.true(fs.existsSync(songFile('Mine')))
  })
})

test('a new name for the same file keeps the file', (t) => {
  withConfig(() => {
    const band = new Band(RATE, recorded('my song'))
    band.file = band.save()
    t.true(band.rename('My Song'))
    t.is(band.file, songFile('my song'))
    t.is(loadSong(songFile('my song')).name, 'My Song')
    t.false(band.rename(' '.repeat(3)))
    t.is(band.message, 'A song needs a name')
    t.is(band.song.name, 'My Song')
  })
})

test('a song opened from elsewhere keeps its file when renamed', (t) => {
  withConfig(() => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-own-'))
    const file = path.join(folder, 'take.json')
    saveSong(recorded('Take'), file)
    const band = new Band(RATE, loadSong(file))
    band.file = file
    t.true(band.rename('Take two'))
    t.is(band.file, file)
    t.is(loadSong(file).name, 'Take two')
    t.false(fs.existsSync(songFile('Take two')))
  })
})

test('renaming a song with nothing recorded writes no file', (t) => {
  withConfig(() => {
    const band = new Band(RATE, { ...newSong(), name: 'Empty' })
    t.true(band.rename('Still empty'))
    t.is(band.songPath(), songFile('Still empty'))
    t.false(fs.existsSync(songsDirectory()))
  })
})

test('Enter on Name types a new name, and the play keys only type', (t) => {
  withConfig(() => {
    const band = new Band(RATE, recorded('Old'))
    const controls = onItem(band, 'Name')
    press(controls, '\r', { return: true })
    t.is(controls.getState().naming, 'Old')
    press(controls, 'u', { ctrl: true })
    t.is(controls.getState().naming, '')
    // Z and x play notes elsewhere; space plays the loop; ? opens help.
    type(controls, 'Zx 2?')
    t.is(controls.getState().naming, 'Zx 2?')
    t.deepEqual(band.lastPlayed, [undefined, undefined, undefined, undefined])
    t.false(band.looper.running)
    t.false(controls.getState().showHelp)
    press(controls, '', { backspace: true })
    press(controls, '\r', { return: true })
    t.is(controls.getState().naming, undefined)
    t.is(band.song.name, 'Zx 2')
    t.true(fs.existsSync(songFile('Zx 2')))
  })
})

test('Esc keeps the old name', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Old' })
  const controls = onItem(band, 'Name')
  press(controls, '\r', { return: true })
  type(controls, 'er')
  press(controls, '', { escape: true })
  t.is(controls.getState().naming, undefined)
  t.is(controls.getState().view, 'song')
  t.is(band.song.name, 'Old')
  t.is(band.message, 'Kept the name Old')
})

test('a name that clashes stays open to try another', (t) => {
  withConfig(() => {
    saveSongs('Taken')
    const band = new Band(RATE, recorded('Mine'))
    const controls = onItem(band, 'Name')
    press(controls, '\r', { return: true })
    press(controls, 'u', { ctrl: true })
    type(controls, 'Taken')
    press(controls, '\r', { return: true })
    t.is(controls.getState().naming, 'Taken')
    t.regex(band.message!, /already a song saved as taken\.json/v)
    type(controls, ' 2')
    // The word goes once the name changes.
    t.is(band.message, undefined)
    press(controls, '\r', { return: true })
    t.is(controls.getState().naming, undefined)
    t.is(band.song.name, 'Taken 2')
  })
})

test('Enter on Open song lists the songs, and Enter opens the chosen one', (t) => {
  withConfig(() => {
    saveSongs('Night drive', 'Bassline idea', 'Night bus')
    const band = new Band(RATE, recorded('Jam A'))
    band.selectTrack(2)
    const controls = onItem(band, 'Open song')
    press(controls, '\r', { return: true })
    const { browser } = controls.getState()
    t.deepEqual(
      browser?.songs.map((song) => song.name),
      ['Night drive', 'Bassline idea', 'Night bus']
    )
    t.is(browser?.selected, 0)

    type(controls, 'nig')
    press(controls, '', { downArrow: true })
    t.is(controls.getState().browser?.selected, 1)
    press(controls, '', { downArrow: true })
    // It stops at the last match.
    t.is(controls.getState().browser?.selected, 1)
    press(controls, '\r', { return: true })
    t.is(controls.getState().browser, undefined)
    t.is(band.song.name, 'Night bus')
    t.is(band.file, songFile('Night bus'))
    t.is(band.looper.recordTrack, 0)
    // What was playing was saved first.
    t.is(loadSong(songFile('Jam A')).name, 'Jam A')
    t.is(band.message, 'Saved jam-a.json and opened Night bus')
  })
})

test('the song list starts past the song that is open, and Esc closes it', (t) => {
  withConfig(() => {
    saveSongs('Open one', 'Other')
    const band = new Band(RATE, loadSong(songFile('Open one')))
    band.file = songFile('Open one')
    const controls = onItem(band, 'Open song')
    press(controls, '\r', { return: true })
    t.is(controls.getState().browser?.selected, 1)
    // A new filter starts past the open song too.
    type(controls, 'o')
    t.is(controls.getState().browser?.selected, 1)
    press(controls, '', { upArrow: true })
    press(controls, '\r', { return: true })
    t.is(band.message, "Open one is the song that's open")
    t.is(controls.getState().browser, undefined)

    press(controls, '\r', { return: true })
    type(controls, 'zzz')
    press(controls, '\r', { return: true })
    t.is(band.message, 'No song matches "zzz"')
    t.not(controls.getState().browser, undefined)
    press(controls, '', { escape: true })
    t.is(controls.getState().browser, undefined)
    t.is(controls.getState().view, 'song')
    t.is(band.song.name, 'Open one')
  })
})

test('with no saved songs, Open song says so', (t) => {
  withConfig(() => {
    const band = new Band(RATE)
    const controls = onItem(band, 'Open song')
    press(controls, '\r', { return: true })
    t.is(controls.getState().browser, undefined)
    t.is(band.message, 'No saved songs yet')
  })
})

test('Ctrl+C still quits while typing', (t) => {
  const band = new Band(RATE)
  let quit = false
  const controls = new Controls({
    band,
    initialView: 'song',
    onQuit() {
      quit = true
    },
  })
  controls.set({ naming: 'x' })
  press(controls, 'c', { ctrl: true })
  t.true(quit)
})

test('typed text follows Shift and Caps Lock as the terminal sends them', (t) => {
  t.is(typedText('a', inkKey()), 'a')
  t.is(typedText('a', inkKey({ shift: true })), 'A')
  t.is(typedText('A', inkKey({ shift: true })), 'A')
  t.is(typedText('a', inkKey({ capsLock: true })), 'A')
  t.is(typedText('1', inkKey({ shift: true })), '!')
  t.is(typedText('-', inkKey({ shift: true })), '_')
  t.is(typedText('\t', inkKey({ tab: true })), '')
  t.is(typedText('ab', inkKey()), 'ab')
})

test.serial(
  'with the text each key types, a name keeps what the layout typed',
  (t) => {
    setReportsKeyText(true)
    try {
      // "/" is Shift+7 on a German keyboard: it stays "/", not "?".
      t.is(typedText('/', inkKey({ shift: true, eventType: 'press' })), '/')
      t.is(typedText('Ä', inkKey({ shift: true, eventType: 'press' })), 'Ä')
    } finally {
      setReportsKeyText(undefined)
    }
  }
)

test('typing a name and Enter in one read renames', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Old' })
  const controls = onItem(band, 'Name')
  controls.handleInput('\r\u{15}Fast\r', inkKey())
  t.is(band.song.name, 'Fast')
  t.is(controls.getState().naming, undefined)
})

test('the song list draws the filter, the count and each song', (t) => {
  withConfig(() => {
    saveSongs('Night drive', 'Bassline idea', 'Night bus')
    const band = new Band(RATE, recorded('Jam'))
    const songs = savedSongs()
    const { lastFrame, unmount } = render(
      <SongPanel
        band={band}
        selected={0}
        height={6}
        width={78}
        browser={{ songs, filter: 'nig', selected: 1 }}
      />
    )
    const frame = lastFrame()!.split('\n')
    unmount()
    t.regex(frame[0]!, /^Open › nig {3}2\/3$/v)
    t.regex(frame[1]!, /^ Night drive\s+1 bar {2}just now$/v)
    t.regex(frame[2]!, /^ Night bus\s+1 bar {2}2 h ago$/v)
    t.is(frame.length, 3)
  })
})

test('names with an emoji or wide characters line up with the rest', (t) => {
  withConfig(() => {
    saveSongs('Plain groove', 'Mañana Ünïcödé 🎸 groove', '夜曲')
    const band = new Band(RATE)
    const { lastFrame, unmount } = render(
      <SongPanel
        band={band}
        selected={0}
        height={5}
        width={78}
        browser={{ songs: savedSongs(), filter: '', selected: 0 }}
      />
    )
    const rows = lastFrame()!.split('\n').slice(1)
    unmount()
    const at = (name: string) =>
      rows.find((row) => row.includes(name))!.indexOf('1 bar')
    // The emoji takes two cells and two UTF-16 units; each of 夜曲 takes
    // two cells and one unit.
    t.is(rows.length, 3)
    t.is(at('🎸'), at('Plain'))
    t.is(at('夜曲') + 2, at('Plain'))
  })
})

test('the letters a filter matched are the ones marked, and wide names cut to fit', (t) => {
  const marked = (name: string, filter: string, room = 32) => {
    const [match] = filterSongs([entry(name)], filter)
    const { runs, padding } = nameRuns(match!, room)
    return {
      matched: runs.filter((run) => run.matched).map((run) => run.text),
      text: runs.map((run) => run.text).join(''),
      padding,
    }
  }

  t.deepEqual(marked('Mañana Ünïcödé 🎸 groove', 'groov').matched, ['groov'])
  t.deepEqual(marked('Mañana Ünïcödé 🎸 groove', 'ñ ü').matched, ['ñ', 'Ü'])
  // 23 characters, the emoji two cells wide.
  t.is(marked('Mañana Ünïcödé 🎸 groove', '').padding, 32 - 24)
  // Eight wide characters fill 16 cells: cut at 10, four fit with the "…".
  const cut = marked('夜曲夜曲夜曲夜曲', '', 10)
  t.is(cut.text, '夜曲夜曲…')
  t.is(cut.padding, 1)
  t.is(cellWidth('🎸'), 2)
  t.is(cellWidth('ñ'), 1)
  t.is(cellWidth('曲'), 2)
})

test('a long name is cut to fit beside its details', (t) => {
  withConfig(() => {
    saveSongs('A very long song name that goes on and on and on')
    const band = new Band(RATE)
    const { lastFrame, unmount } = render(
      <SongPanel
        band={band}
        selected={0}
        height={4}
        width={MIN_COLUMNS - 2}
        browser={{ songs: savedSongs(), filter: '', selected: 0 }}
      />
    )
    const row = lastFrame()!.split('\n', 2)[1]!
    unmount()
    t.true(row.length <= MIN_COLUMNS - 2)
    t.regex(row, /^ A very long song name that goe… +1 bar {2}just now$/v)
  })
})

test('the rename line shows the name being typed', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Old' })
  const { lastFrame, unmount } = render(
    <SongPanel band={band} selected={0} height={6} naming="New na" />
  )
  const frame = lastFrame()!
  unmount()
  t.regex(frame, /Rename Old\nName New na/v)
})

test.serial('the app shows the song list and its footer', async (t) => {
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = fs.mkdtempSync(
    path.join(os.tmpdir(), 'tband-browser-')
  )
  try {
    saveSongs('Night drive', 'Night bus')
    const band = new Band(RATE)
    const { lastFrame, stdin, unmount } = render(
      <App band={band} initialView="song" />
    )
    const wait = async () =>
      new Promise((resolve) => {
        setTimeout(resolve, 30)
      })
    await wait()
    for (let index = 0; index < 10; index++) {
      stdin.write('\u{1B}[B')
      // eslint-disable-next-line no-await-in-loop
      await wait()
    }

    t.regex(lastFrame()!, / Open song {4}2 saved \(Enter lists them\) Enter/v)
    stdin.write('\r')
    await wait()
    stdin.write('bus')
    await wait()
    const frame = lastFrame()!
    unmount()
    t.regex(frame, /Open › bus {3}1\/2/v)
    t.regex(frame, / Night bus/v)
    t.regex(
      frame,
      /Type to filter {2}↑↓ choose {2}Enter open {2}⌫ erase {2}Esc back/v
    )
  } finally {
    if (before === undefined) {
      delete process.env['XDG_CONFIG_HOME']
    } else {
      process.env['XDG_CONFIG_HOME'] = before
    }
  }
})

test('the typing footers fit the narrowest window', (t) => {
  for (const what of ['browse', 'rename'] as const) {
    t.true(typingFooter(what, MIN_COLUMNS - 2).length <= MIN_COLUMNS - 2)
  }

  t.is(
    typingFooter('rename', 98),
    'Type a name  Enter rename  ⌫ erase  Ctrl+U clear  Esc keep'
  )
})

test('the help says the Song screen names and opens songs', (t) => {
  const screens = new Map(
    HELP_SECTIONS.find(([title]) => title === 'Screens')![1]
  )
  t.is(screens.get('K'), 'Song: name, open, save')
})

test('exports are named after the song, in any script', (t) => {
  const base = (name: string) => {
    const band = new Band(RATE, { ...newSong(), name })
    return path.basename(exportBase(band))
  }

  t.regex(base('Morning Jam!'), /^tband-morning-jam-\d{8}-\d{6}$/v)
  t.regex(base('夜曲'), /^tband-夜曲-\d{8}-\d{6}$/v)
  t.regex(base('Mañana'), /^tband-mañana-\d{8}-\d{6}$/v)
  const emoji = base('🎸')
  t.regex(emoji, /^tband-untitled-[\da-f]{8}-\d{8}-\d{6}$/v)
  // Two names with no letters don't share a file.
  t.not(emoji.slice(0, 23), base('🥁').slice(0, 23))
  const band = new Band(RATE)
  t.is(path.dirname(exportBase(band)), process.cwd())
  // The export folder setting moves them.
  band.exportFolder = path.join(os.tmpdir(), 'tband-exports')
  t.is(path.dirname(exportBase(band)), band.exportFolder)
})

test('Open song counts the saved songs without reading the folder every draw', (t) => {
  withConfig(() => {
    let reads = 0
    let clock = 0
    const count = songCounter(
      () => {
        reads++
        return listSongs()
      },
      () => clock
    )
    t.is(count(), 0)
    saveSongs('One', 'Two')
    // Draws within a quarter second don't even look at the folder.
    t.is(count(), 0)
    clock = 250
    t.is(count(), 2)
    for (let draw = 0; draw < 10; draw++) {
      count()
    }

    t.is(reads, 2)
    // A change the folder's time misses shows a second later.
    fs.rmSync(listSongs()[0]!)
    const old = Date.now() / 1000 - 60
    fs.utimesSync(songsDirectory(), old, old)
    clock = 500
    t.is(count(), 1)
    t.is(reads, 3)
    fs.rmSync(listSongs()[0]!)
    fs.utimesSync(songsDirectory(), old, old)
    clock = 750
    t.is(count(), 1)
    clock = 1500
    t.is(count(), 0)
  })
})

test('a note held as the name line opens still ends when its key comes up', (t) => {
  const band = new Band(RATE)
  band.selectTrack(1)
  const controls = new Controls({ band, initialView: 'song' })
  const name = SONG_ITEMS.findIndex((item) => item.label === 'Name')
  controls.set({ songItem: name })
  controls.handleInput('z', inkKey({ eventType: 'press' }))
  t.is([...band.heldKeys()].length, 1)
  controls.handleInput('\r', inkKey({ return: true, eventType: 'press' }))
  t.not(controls.getState().naming, undefined)
  controls.handleInput('z', inkKey({ eventType: 'release' }))
  t.is([...band.heldKeys()].length, 0)
  controls.dispose()
})

test.serial(
  'a name in another script keeps its letters, and an old file is still found',
  (t) => {
    withConfig(() => {
      t.is(path.basename(songFile('Mañana')), 'mañana.json')
      t.is(path.basename(songFile('夜曲')), '夜曲.json')
      // Saved before names kept their letters: found under the old name.
      const old = path.join(songsDirectory(), 'ma-ana.json')
      fs.mkdirSync(songsDirectory(), { recursive: true })
      saveSong(newSong(), old)
      t.is(songFile('Mañana'), old)
    })
  }
)
