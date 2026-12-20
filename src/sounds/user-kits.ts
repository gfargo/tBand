import fs from 'node:fs'
import path from 'node:path'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import { configDirectory, fileSlug, writeFileAtomic } from '../song/song.js'
import { loadDrumFolder } from './drums.js'
import { LIBRARY } from './library.js'
import { sanitizeSound } from './sanitize.js'
import { setSoundsFor } from './sets.js'

export const kitsDirectory = (kind: TrackKind): string =>
  path.join(configDirectory(), 'kits', kind)

const slug = (name: string): string => fileSlug(name, 'kit')

/**
Where a kit of the user's is kept, and what goes in its file.
*/
export const userKitFile = (sound: Sound): string =>
  path.join(kitsDirectory(sound.kind), `${slug(sound.name)}.json`)

export const userKitText = (sound: Sound): string =>
  JSON.stringify({ app: 'tband', ...sound, user: true }, undefined, 1)

/**
Save a track's sound as a kit of its own, so it shows up in the list next
time.
*/
export const saveUserKit = (sound: Sound): string => {
  const file = userKitFile(sound)
  writeFileAtomic(file, userKitText(sound))
  return file
}

const loadedFolders = new Set<string>()

/**
Note that a kit's folder of WAVs is loaded already, as the Convert screen's
kit is once its worker job reads it back, so the kit list doesn't read it
all again on the main thread.
*/
export const markSamplesLoaded = (directory: string): void => {
  loadedFolders.add(directory)
}

/**
A drum kit made from samples keeps its WAVs in a folder: the one it was
loaded from with --samples, or one next to its file. Load them once, so the
engine can play the kit.
*/
const loadSamplesFor = (sound: Sound): void => {
  if (
    sound.kind !== 'drums' ||
    sound.drumKit === undefined ||
    sound.drumKit === ''
  ) {
    return
  }

  const directory =
    sound.samples ?? path.join(kitsDirectory('drums'), slug(sound.drumKit))
  if (loadedFolders.has(directory) || !fs.existsSync(directory)) {
    return
  }

  loadedFolders.add(directory)
  loadDrumFolder(directory, sound.drumKit)
}

/**
Kits made with --samples this run, or found in a song that was opened, so
the kit list can get back to them.
*/
const sampleKits: Sound[] = []

/**
Put a kit made from a folder of samples in the kit list. A kit of the same
name takes its place.
*/
export const addSampleKit = (sound: Sound): void => {
  const index = sampleKits.findIndex((kit) => kit.name === sound.name)
  sampleKits[index === -1 ? sampleKits.length : index] = sound
}

/**
Load the --samples kits a song's tracks play, and list them with the other
kits. Returns the folders that are gone.
*/
export const loadSongSampleKits = (sounds: readonly Sound[]): string[] => {
  const missing: string[] = []
  for (const sound of sounds) {
    if (sound.kind !== 'drums' || sound.samples === undefined) {
      continue
    }

    if (!fs.existsSync(sound.samples)) {
      missing.push(sound.samples)
      continue
    }

    loadSamplesFor(sound)
    addSampleKit(cloneSound(sound))
  }

  return missing
}

/**
Kits the user saved for a track. Broken files are skipped.
*/
export const loadUserKits = (kind: TrackKind): Sound[] => {
  let files: string[]
  try {
    files = fs
      .readdirSync(kitsDirectory(kind))
      .filter((file) => file.endsWith('.json'))
      .toSorted()
  } catch {
    return []
  }

  const base = LIBRARY[kind][0]!
  const kits: Sound[] = []
  for (const file of files) {
    try {
      const text = fs.readFileSync(path.join(kitsDirectory(kind), file), 'utf8')
      const data = JSON.parse(text) as Partial<Sound> & { app?: string }
      if (data.app !== 'tband' || data.kind !== kind) {
        continue
      }

      const sound = { ...sanitizeSound(data, base), user: true }
      loadSamplesFor(sound)
      kits.push(sound)
    } catch {
      // Skip a kit that can't be read.
    }
  }

  return kits
}

/**
Every kit for a track: the built-in ones, the user's, the ones made with
--samples, then the slice sets it can play.
*/
export const soundsFor = (kind: TrackKind): Sound[] => {
  const kits = [...LIBRARY[kind], ...loadUserKits(kind)]
  const names = new Set(kits.map((kit) => kit.name))
  const samples = sampleKits.filter(
    (kit) => kit.kind === kind && !names.has(kit.name)
  )
  for (const kit of samples) {
    names.add(kit.name)
  }

  return [
    ...kits,
    ...samples,
    ...setSoundsFor(kind).filter((sound) => !names.has(sound.name)),
  ]
}
