import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { Band } from '../band/band.js'
import { loadSong, newSong, saveSong, songFile } from '../song/song.js'
import { RATE } from './helpers.js'

test('a new jam saves to the songs folder', (t) => {
  const band = new Band(RATE, { ...newSong(), name: 'Morning' })
  t.is(band.songPath(), songFile('Morning'))
})

test('a song opened from a file saves back to that file', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tband-'))
  const file = path.join(directory, 'x.json')
  saveSong({ ...newSong(), name: 'Here', tempo: 97 }, file)

  const band = new Band(RATE)
  band.load(file)
  t.is(band.songPath(), file)
  band.song.tempo = 101
  t.is(band.save(), file)
  t.is(loadSong(file).tempo, 101)
  fs.rmSync(directory, { recursive: true })
})
