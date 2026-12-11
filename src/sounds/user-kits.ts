import fs from 'node:fs'
import path from 'node:path'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import { configDirectory } from '../song/song.js'
import { loadDrumFolder } from './drums.js'
import { LIBRARY } from './library.js'

export const kitsDirectory = (kind: TrackKind): string =>
  path.join(configDirectory(), 'kits', kind)

const slug = (name: string): string => {
  const text = name
    .toLowerCase()
    .replaceAll(/[^\da-z]+/gv, '-')
    .replaceAll(/^-|-$/gv, '')
  return text === '' ? 'kit' : text
}

/**
Save a track's sound as a kit of its own, so it shows up in the list next
time.
*/
export const saveUserKit = (sound: Sound): string => {
  const directory = kitsDirectory(sound.kind)
  fs.mkdirSync(directory, { recursive: true })
  const file = path.join(directory, `${slug(sound.name)}.json`)
  fs.writeFileSync(
    file,
    JSON.stringify({ app: 'tband', ...sound, user: true }, undefined, 1)
  )
  return file
}

const loadedFolders = new Set<string>()

/**
A drum kit made from samples keeps its WAVs in a folder next to its file.
Load them once, so the engine can play the kit.
*/
const loadSamplesFor = (sound: Partial<Sound>): void => {
  if (
    sound.kind !== 'drums' ||
    sound.drumKit === undefined ||
    sound.drumKit === ''
  ) {
    return
  }

  const directory = path.join(kitsDirectory('drums'), slug(sound.drumKit))
  if (loadedFolders.has(directory) || !fs.existsSync(directory)) {
    return
  }

  loadedFolders.add(directory)
  loadDrumFolder(directory, sound.drumKit)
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

      loadSamplesFor(data)
      const sound = cloneSound(base)
      kits.push({
        ...sound,
        ...data,
        effects: { ...sound.effects, ...data.effects },
        ...(sound.synth && { synth: { ...sound.synth, ...data.synth } }),
        user: true,
      })
    } catch {
      // Skip a kit that can't be read.
    }
  }

  return kits
}

/**
Every kit for a track: the built-in ones, then the user's.
*/
export const soundsFor = (kind: TrackKind): Sound[] => [
  ...LIBRARY[kind],
  ...loadUserKits(kind),
]
