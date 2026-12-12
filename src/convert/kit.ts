import fs from 'node:fs'
import path from 'node:path'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import type { DrumHit } from '../analysis/drums.js'
import { PADS, type PadId } from '../drums/pads.js'

export type MadeKit = {
  /**
  One sample per pad that got a hit.
  */
  samples: Partial<Record<PadId, Float32Array>>
  /**
  The pad each hit plays in the new kit, in hit order.
  */
  pads: PadId[]
}

/**
Pads a second kind of hit can move to, when two different sounds were
sorted onto the same drum.
*/
const SPARE: Record<string, PadId[]> = {
  kick: ['lowTom', 'midTom'],
  snare: ['clap', 'rim', 'highTom'],
  closedHat: ['cowbell', 'ride'],
  openHat: ['crash', 'ride'],
}

const sliceHit = (
  audio: Float32Array,
  rate: number,
  start: number,
  end: number
): Float32Array => {
  const from = Math.max(0, start - Math.round(rate * 0.003))
  const to = Math.min(audio.length, end, from + Math.round(rate * 1.2))
  const slice = audio.slice(from, to)
  let peak = 0
  for (const sample of slice) {
    peak = Math.max(peak, Math.abs(sample))
  }

  const gain = peak > 1e-6 ? 0.9 / peak : 1
  const fadeIn = Math.min(slice.length, Math.round(rate * 0.002))
  const fadeOut = Math.min(slice.length, Math.round(rate * 0.03))
  for (let index = 0; index < slice.length; index++) {
    let shape = 1
    if (index < fadeIn) {
      shape = index / fadeIn
    }

    const fromEnd = slice.length - 1 - index
    if (fromEnd < fadeOut) {
      shape *= fromEnd / fadeOut
    }

    slice[index] = slice[index]! * gain * shape
  }

  return slice
}

/**
Turn a recording's hits into a drum kit: the loudest hit of each kind
becomes that drum. A hit that sounds clearly unlike the others sorted
with it (its brightness differs by more than half an octave) gets a pad
of its own.
*/
export const makeKit = (
  hits: readonly DrumHit[],
  audio: Float32Array,
  rate: number,
  analysisRate: number
): MadeKit => {
  const scale = rate / analysisRate
  const samples: Partial<Record<PadId, Float32Array>> = {}
  const used = new Set<PadId>()
  // Each kind's sounds: the brightness of the pad's sample and the pad.
  const voices = new Map<PadId, Array<{ centroid: number; pad: PadId }>>()
  const order = hits
    .map((_, index) => index)
    .toSorted((a, b) => hits[b]!.velocity - hits[a]!.velocity)
  const pads: PadId[] = hits.map((hit) => hit.pad)
  for (const number of order) {
    const hit = hits[number]!
    const existing = voices.get(hit.pad) ?? []
    const match = existing.find(
      (voice) => Math.abs(Math.log2(hit.centroid / voice.centroid)) < 0.5
    )
    if (match) {
      pads[number] = match.pad
      continue
    }

    const pad =
      existing.length === 0
        ? hit.pad
        : (SPARE[hit.pad] ?? []).find((spare) => !used.has(spare))
    if (pad === undefined) {
      pads[number] = existing[0]!.pad
      continue
    }

    used.add(pad)
    existing.push({ centroid: hit.centroid, pad })
    voices.set(hit.pad, existing)
    const start = Math.round(hit.index * scale)
    const next = hits[number + 1]
    const end = next ? Math.round(next.index * scale) : audio.length
    samples[pad] = sliceHit(audio, rate, start, end)
    pads[number] = pad
  }

  return { samples, pads }
}

/**
Write a made kit as a folder of WAVs named the way `--samples` expects.
*/
export const writeKit = (
  kit: MadeKit,
  directory: string,
  rate: number
): string[] => {
  fs.mkdirSync(directory, { recursive: true })
  const written: string[] = []
  for (const pad of PADS) {
    const sample = kit.samples[pad.id]
    if (!sample) {
      continue
    }

    const file = path.join(directory, `${pad.aliases[0]}.wav`)
    fs.writeFileSync(file, encodeWav(sample, rate, 1))
    written.push(file)
  }

  return written
}
