import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import type { Band } from '../band/band.js'
import { decodeWav, encodeWav } from '../audio/wav.js'
import { PADS, type PadId } from '../drums/pads.js'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import { keyName, noteName, usesFlats } from '../music/theory.js'
import { LIBRARY } from '../sounds/library.js'
import { loadDrumFolder } from '../sounds/drums.js'
import { kitsDirectory, saveUserKit } from '../sounds/user-kits.js'
import { BAR_TICKS, configDirectory, quantizeTicks } from '../song/song.js'
import type { ConvertControls } from '../ui/controls.js'
import { analyse } from './analyse.js'
import { makeKit, writeKit } from './kit.js'
import {
  RECORD_RATE,
  startCapture,
  type Capture,
  type RecorderCommand,
} from './recorder.js'
import { hitsToEvents, notesToEvents, type Placement } from './to-song.js'

export type ConvertItem = {
  id: 'source' | 'length' | 'target' | 'snap' | 'go'
  label: string
  value: string
}

export type ConvertState = {
  items: ConvertItem[]
  status: string | undefined
  busy: boolean
}

export type ConverterOptions = {
  recorder?: RecorderCommand
  /**
  Files named on the command line, offered first.
  */
  files?: string[]
  /**
  Where to look for WAV files (default: the current folder).
  */
  directory?: string
  /**
  How late the microphone's audio arrives, in seconds.
  */
  inputLatency?: number
}

const MICROPHONE = '\u0000microphone'
const BAR_CHOICES = [1, 2, 4, 8] as const
const DRUM_TARGETS = ['beat', 'kit', 'both'] as const
type DrumTarget = (typeof DRUM_TARGETS)[number]

const DRUM_TARGET_TEXT: Record<DrumTarget, string> = {
  beat: 'a beat, played on the current kit',
  kit: 'a new kit made from the hits',
  both: 'a new kit and the beat that plays it',
}

const MELODIC_TARGET_TEXT: Record<Exclude<TrackKind, 'drums'>, string> = {
  bass: 'a bass line (moved down to bass range)',
  chords: 'chords: one per note, on its scale degree',
  lead: 'a lead line',
}

export const recordingsDirectory = (): string =>
  path.join(configDirectory(), 'recordings')

const slug = (name: string): string => {
  const text = name
    .toLowerCase()
    .replaceAll(/[^\da-z]+/gv, '-')
    .replaceAll(/^-|-$/gv, '')
  return text === '' ? 'kit' : text
}

const wavFiles = (directory: string): string[] => {
  try {
    return fs
      .readdirSync(directory)
      .filter((file) => file.toLowerCase().endsWith('.wav'))
      .map((file) => path.join(directory, file))
  } catch {
    return []
  }
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`

const PAD_WORD: Partial<Record<PadId, string>> = {
  kick: 'kick',
  snare: 'snare',
  closedHat: 'hat',
  openHat: 'open hat',
}

/**
The Convert screen: pick a WAV file or the microphone, and turn what it
hears into notes, chords, a beat or a drum kit for the selected track.
*/
export class Converter implements ConvertControls {
  private sourceIndex = 0
  private bars: (typeof BAR_CHOICES)[number] = 2
  private drumTarget: DrumTarget = 'beat'
  private snap: 'scale' | 'chromatic' = 'scale'
  private status: string | undefined
  private busy = false
  private capture: Capture | undefined
  private finishRecording: (() => void) | undefined
  private snapshot: ConvertState = { items: [], status: undefined, busy: false }
  private files: string[] = []
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly band: Band,
    private readonly options: ConverterOptions = {}
  ) {
    this.refreshFiles()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getState = (): ConvertState => {
    const items = this.items()
    const same =
      items.length === this.snapshot.items.length &&
      items.every(
        (item, index) =>
          item.value === this.snapshot.items[index]!.value &&
          item.label === this.snapshot.items[index]!.label
      ) &&
      this.snapshot.status === this.status &&
      this.snapshot.busy === this.busy
    if (!same) {
      this.snapshot = { items, status: this.status, busy: this.busy }
    }

    return this.snapshot
  }

  count = (): number => this.items().length

  change = (item: number, direction: 1 | -1): void => {
    if (this.busy) {
      return
    }

    const id = this.items()[item]?.id

    switch (id) {
      case 'source': {
        this.refreshFiles()
        const count = this.sources().length
        if (count > 0) {
          this.sourceIndex = (this.sourceIndex + direction + count) % count
        }

        break
      }

      case 'length': {
        const index = BAR_CHOICES.indexOf(this.bars)
        this.bars =
          BAR_CHOICES[
            Math.min(BAR_CHOICES.length - 1, Math.max(0, index + direction))
          ]!
        break
      }

      case 'target': {
        const index = DRUM_TARGETS.indexOf(this.drumTarget)
        this.drumTarget =
          DRUM_TARGETS[
            (index + direction + DRUM_TARGETS.length) % DRUM_TARGETS.length
          ]!
        break
      }

      case 'snap': {
        this.snap = this.snap === 'scale' ? 'chromatic' : 'scale'
        break
      }

      case 'go':
      case undefined: {
        break
      }
    }

    this.emit()
  }

  run = (): void => {
    if (this.finishRecording) {
      this.finishRecording()
      return
    }

    if (this.busy) {
      return
    }

    const source = this.sources()[this.sourceIndex]
    if (source === undefined) {
      this.setStatus(
        'No WAV files in this folder and no microphone recorder found. Start tBand with --convert file.wav, or install SoX for the microphone.'
      )
      return
    }

    if (source === MICROPHONE) {
      this.recordMicrophone()
      return
    }

    let audio: Float32Array
    let rate: number
    try {
      const decoded = decodeWav(fs.readFileSync(source))
      audio = decoded.data
      rate = decoded.sampleRate
    } catch (error) {
      this.setStatus(
        `Couldn't read ${path.basename(source)}: ${(error as Error).message}`
      )
      return
    }

    this.process(audio, rate, 0, path.basename(source, path.extname(source)))
  }

  /**
  Stop a recording in progress, for quitting.
  */
  async dispose(): Promise<void> {
    this.finishRecording = undefined
    await this.capture?.stop()
    this.listeners.clear()
  }

  /**
  Turn audio into events on the selected track. `startTick` is where in
  the loop the audio's first sample falls.
  */
  process(
    audio: Float32Array,
    rate: number,
    startTick: number,
    name: string
  ): void {
    const { band } = this
    const { track } = band
    const { kind } = band.trackState.sound
    this.busy = true
    this.setStatus(`Listening to ${name}…`)
    // Let the screen show the message before the work starts.
    setTimeout(() => {
      try {
        this.setStatus(this.convert(audio, rate, startTick, name, track, kind))
      } catch (error) {
        this.setStatus(`Converting failed: ${(error as Error).message}`)
      } finally {
        this.busy = false
        this.emit()
      }
    }, 20)
  }

  private convert(
    audio: Float32Array,
    rate: number,
    startTick: number,
    name: string,
    track: number,
    kind: TrackKind
  ): string {
    const { band } = this
    const { song } = band
    const placement: Placement = {
      startTick,
      tempo: song.tempo,
      loopTicks: song.loopTicks,
      grid: quantizeTicks(song.quantize),
    }
    const label = band.trackLabel(track)
    if (kind === 'drums') {
      const analysis = analyse(audio, rate, 'hits')
      if (analysis.hits.length === 0) {
        return "Didn't hear any hits. Try tapping or beatboxing closer to the mic."
      }

      let { hits } = analysis
      const counts = new Map<string, number>()
      for (const hit of hits) {
        const word = PAD_WORD[hit.pad] ?? hit.pad
        counts.set(word, (counts.get(word) ?? 0) + 1)
      }

      const found = `Found ${[...counts].map(([word, count]) => plural(count, word)).join(', ')}.`
      const parts: string[] = [found]
      if (this.drumTarget !== 'beat') {
        const kit = makeKit(hits, audio, rate, analysis.analysisRate)
        const kitName = this.uniqueKitName(`${name} kit`)
        const directory = path.join(kitsDirectory('drums'), slug(kitName))
        writeKit(kit, directory, rate)
        loadDrumFolder(directory, kitName)
        const sound: Sound = {
          ...cloneSound(LIBRARY.drums[0]!),
          name: kitName,
          description: `Made from ${name}`,
          drumKit: kitName,
          pads: {},
          user: true,
        }
        saveUserKit(sound)
        band.selectTrack(track)
        band.setSound(sound)
        hits = hits.map((hit, index) => ({
          ...hit,
          pad: kit.pads[index] ?? hit.pad,
        }))
        const pads = PADS.filter((pad) => kit.samples[pad.id]).map((pad) =>
          pad.name.toLowerCase()
        )
        parts.push(`Made the kit "${kitName}" (${pads.join(', ')}).`)
      }

      if (this.drumTarget !== 'kit') {
        const converted = hitsToEvents(hits, placement)
        band.looper.addLayer(track, converted.events, converted.loopTicks)
        parts.push(
          `Added the beat to ${label} as a new layer; Backspace undoes it.`
        )
        if (converted.dropped > 0) {
          parts.push(
            `Left out ${plural(converted.dropped, 'hit')} past ${converted.loopTicks / BAR_TICKS} bars.`
          )
        }
      }

      band.changed()
      return parts.join(' ')
    }

    const analysis = analyse(audio, rate, 'notes')
    if (analysis.notes.length === 0) {
      return "Didn't hear any clear notes. Hum or sing one note at a time, close to the mic."
    }

    const converted = notesToEvents(
      analysis.notes,
      kind,
      {
        key: song.key,
        scale: song.scale,
        octave: band.song.tracks[track]!.octave,
        snap: this.snap,
      },
      placement
    )
    band.looper.addLayer(track, converted.events, converted.loopTicks)
    band.changed()
    const flats = usesFlats(song.key)
    const all = converted.events.flatMap((event) => event.notes ?? [])
    const range =
      all.length > 0
        ? ` from ${noteName(Math.min(...all), flats)} to ${noteName(Math.max(...all), flats)}`
        : ''
    const what = plural(
      converted.events.length,
      kind === 'chords' ? 'chord' : 'note'
    )
    const dropped =
      converted.dropped > 0
        ? ` Left out ${converted.dropped} past ${converted.loopTicks / BAR_TICKS} bars.`
        : ''
    return `Added ${what}${range} to ${label} as a new layer; Backspace undoes it.${dropped}`
  }

  private recordMicrophone(): void {
    const { recorder } = this.options
    if (!recorder) {
      return
    }

    const { band } = this
    const { looper, engine } = band
    const rate = RECORD_RATE
    const { framesPerTick } = looper
    const latency = Math.round((this.options.inputLatency ?? 0.03) * rate)
    let startFrame: number
    let lengthTicks: number
    let startTick = 0
    let countingIn = false
    if (looper.hasLoop) {
      if (!looper.running) {
        looper.play()
      }

      // The next time the loop comes round, at least a moment from now.
      const loop = band.song.loopTicks
      const soon = looper.tickAt(band.heard() + Math.round(rate * 0.35))
      const tick = Math.ceil(soon / loop) * loop
      startFrame = looper.frameAt(tick)
      lengthTicks = loop
    } else {
      // A bar to count in, then the recording.
      const beat = framesPerTick * 96
      const countIn = engine.frame + Math.round(rate * 0.3)
      lengthTicks = this.bars * BAR_TICKS
      startFrame = countIn + 4 * beat - (engine.frame - band.heard())
      for (let index = 0; index < 4 + this.bars * 4; index++) {
        engine.schedule(Math.round(countIn + index * beat), {
          type: 'click',
          accent: index % 4 === 0,
        })
      }

      startTick = 0
      countingIn = true
    }

    const lengthFrames = Math.round(lengthTicks * framesPerTick)
    const capture = startCapture(recorder)
    this.capture = capture
    this.busy = true
    let firstFrame: number | undefined
    let failed: string | undefined
    capture.onFirstData = (samples) => {
      firstFrame = band.heard() - samples - latency
    }

    capture.onError = (message) => {
      failed = message
    }

    const finish = (early: boolean) => {
      clearInterval(timer)
      this.finishRecording = undefined
      if (early && countingIn) {
        // The count-in and its clicks through the take were queued ahead.
        engine.cancel((event) => event.type === 'click')
      }

      const cancelled = early && band.heard() < startFrame
      void capture.stop().then(() => {
        this.capture = undefined
        if (cancelled) {
          this.busy = false
          this.setStatus('Cancelled before recording started.')
          return
        }

        if (failed !== undefined || firstFrame === undefined) {
          this.busy = false
          this.setStatus(
            `The microphone didn't record: ${failed ?? 'no sound arrived'}. Check your input device, or pick a WAV file.`
          )
          return
        }

        const all = capture.samples()
        const offset = Math.round(startFrame - firstFrame)
        const region = new Float32Array(lengthFrames)
        for (let index = 0; index < lengthFrames; index++) {
          region[index] = all[offset + index] ?? 0
        }

        const name = `take-${new Date()
          .toISOString()
          .slice(0, 19)
          .replaceAll(/[\-:T]/gv, '')}`
        try {
          fs.mkdirSync(recordingsDirectory(), { recursive: true })
          fs.writeFileSync(
            path.join(recordingsDirectory(), `${name}.wav`),
            encodeWav(region, rate, 1)
          )
          this.refreshFiles()
        } catch {
          // Keeping the take is a bonus; converting still works without it.
        }

        if (early) {
          this.busy = false
          this.setStatus(
            `Stopped early. The take is saved as ${name}.wav in ${recordingsDirectory()}.`
          )
          return
        }

        this.busy = false
        this.process(region, rate, startTick, name)
      })
    }

    this.finishRecording = () => {
      finish(true)
    }

    const timer = setInterval(() => {
      if (failed !== undefined) {
        finish(false)
        return
      }

      const heard = band.heard()

      if (heard < startFrame) {
        const beats = Math.ceil((startFrame - heard) / (framesPerTick * 96))
        this.setStatus(
          `Get ready: recording starts in ${plural(beats, 'beat')}. Enter cancels.`
        )
      } else if (heard < startFrame + lengthFrames + Math.round(rate * 0.15)) {
        const bar = Math.min(
          lengthTicks / BAR_TICKS,
          Math.floor((heard - startFrame) / (framesPerTick * BAR_TICKS)) + 1
        )
        this.setStatus(
          `● Recording bar ${bar} of ${lengthTicks / BAR_TICKS}. Enter stops early.`
        )
      } else {
        finish(false)
      }
    }, 100)
  }

  private uniqueKitName(base: string): string {
    const taken = new Set(
      this.band.sounds().map((sound) => sound.name.toLowerCase())
    )
    let name = base
    for (let number = 2; taken.has(name.toLowerCase()); number++) {
      name = `${base} ${number}`
    }

    return name
  }

  private sources(): string[] {
    return [...(this.options.recorder ? [MICROPHONE] : []), ...this.files]
  }

  private refreshFiles(): void {
    const current = this.sources()[this.sourceIndex]
    const seen = new Set<string>()
    const recordings = wavFiles(recordingsDirectory()).toSorted().toReversed()
    this.files = [
      ...(this.options.files ?? []).map((file) => path.resolve(file)),
      ...wavFiles(this.options.directory ?? process.cwd()).toSorted(),
      ...recordings,
    ].filter((file) => {
      if (seen.has(file)) {
        return false
      }

      seen.add(file)
      return true
    })
    const index = current === undefined ? -1 : this.sources().indexOf(current)
    this.sourceIndex = Math.max(0, index)
  }

  private items(): ConvertItem[] {
    const { band } = this
    const { kind } = band.trackState.sound
    const source = this.sources()[this.sourceIndex]
    const items: ConvertItem[] = []
    let sourceText: string
    if (source === undefined) {
      sourceText = 'no WAV files here (try --convert file.wav)'
    } else if (source === MICROPHONE) {
      sourceText = `microphone (${this.options.recorder!.name})`
    } else {
      sourceText = path.relative(process.cwd(), source)
      if (sourceText === '' || sourceText.startsWith('..')) {
        sourceText = path.basename(source)
      }
    }

    const count = this.sources().length
    items.push({
      id: 'source',
      label: 'From',
      value:
        count > 1
          ? `${sourceText}  (${this.sourceIndex + 1}/${count}, ← → for more)`
          : sourceText,
    })
    if (source === MICROPHONE) {
      items.push({
        id: 'length',
        label: 'Length',
        value: band.looper.hasLoop
          ? `the loop (${plural(band.song.loopTicks / BAR_TICKS, 'bar')}), from the top`
          : `${plural(this.bars, 'bar')} after a bar of clicks`,
      })
    }

    items.push({
      id: 'target',
      label: 'Turn into',
      value:
        kind === 'drums'
          ? DRUM_TARGET_TEXT[this.drumTarget]
          : MELODIC_TARGET_TEXT[kind],
    })
    if (kind !== 'drums') {
      items.push({
        id: 'snap',
        label: 'Snap notes',
        value:
          this.snap === 'scale'
            ? `to ${keyName(band.song.key)} ${band.song.scale}`
            : 'to the nearest semitone',
      })
    }

    let go = 'press Enter to convert'
    if (this.finishRecording) {
      go = 'press Enter to stop'
    } else if (source === MICROPHONE) {
      go = 'press Enter to record, then convert'
    }

    items.push({
      id: 'go',
      label: 'Go',
      value: `${go} (onto ${band.trackLabel(band.track)})`,
    })
    return items
  }

  private setStatus(status: string | undefined): void {
    this.status = status
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }

    this.band.changed()
  }
}
