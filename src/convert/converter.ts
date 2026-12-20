import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { decodeWav, encodeWav } from '@gfargo/tsoundkit/wav'
import {
  ownBuffer,
  type AudioJobs,
  type WorkerPool,
} from '@gfargo/tsoundkit/worker'
import type { Band } from '../band/band.js'
import { PADS, type PadId } from '../drums/pads.js'
import { cloneSound, type Sound, type TrackKind } from '../engine/patch.js'
import {
  keyName,
  noteName,
  usesFlats,
  type Key,
  type ScaleMode,
} from '../music/theory.js'
import { KITS } from '../drums/kits.js'
import { kitSounds } from '../drums/sounds.js'
import { LIBRARY } from '../sounds/library.js'
import { addSampleSet } from '../sounds/drums.js'
import {
  kitsDirectory,
  markSamplesLoaded,
  userKitFile,
  userKitText,
} from '../sounds/user-kits.js'
import {
  BAR_TICKS,
  configDirectory,
  fileSlug,
  quantizeTicks,
} from '../song/song.js'
import type { ConvertControls } from '../ui/controls.js'
import { keyLabel } from '../ui/keys.js'
import { analyse, type Analysis } from './analyse.js'
import {
  defaultPart,
  midiParts,
  midiToEvents,
  partsFor,
  type MidiPart,
} from './from-midi.js'
import { readMidi, type MidiFile } from './midi-file.js'
import type { jobs as convertJobTable } from './jobs.js'
import { buildKit, type BuiltKit, type KitInput } from './kit.js'
import {
  RECORD_RATE,
  startCapture,
  type Capture,
  type RecorderCommand,
} from './recorder.js'
import {
  fitRecording,
  hitsToEvents,
  leftOut,
  notesToEvents,
  plural,
  type Placement,
} from './to-song.js'

export type ConvertItem = {
  id: 'source' | 'part' | 'length' | 'target' | 'snap' | 'go'
  label: string
  value: string
}

export type ConvertState = {
  items: ConvertItem[]
  status: string | undefined
  busy: boolean
}

/**
What the Convert screen is doing that quitting would lose.
*/
export type ConvertActivity = 'recording' | 'converting'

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
  /**
  Longest loop a conversion sets, in bars, when there's no loop yet: the
  `convertBars` setting. Unless set, a recording sets up to
  MAX_CONVERTED_BARS and a MIDI file up to MAX_IMPORTED_BARS.
  */
  maxBars?: number
  /**
  Reads and listens to recordings off the main thread, so the keys and the
  sound go on while it works and Esc can stop it: tSoundKit's audio worker
  with `convertJobs`. Without it the work holds the screen until it's done.
  */
  worker?: ConvertWorker
}

/**
What the Convert screen runs its work on.
*/
export type ConvertWorker = Pick<
  WorkerPool<Pick<AudioJobs, 'readWav'> & typeof convertJobTable>,
  'run'
>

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

const slug = (name: string): string => fileSlug(name, 'kit')

export const isMidiFile = (file: string): boolean => /\.midi?$/iv.test(file)

/**
The WAV files in a folder, and with `midi`, its MIDI files too.
*/
const sourceFiles = (directory: string, midi = true): string[] => {
  try {
    return fs
      .readdirSync(directory)
      .filter(
        (file) =>
          file.toLowerCase().endsWith('.wav') || (midi && isMidiFile(file))
      )
      .map((file) => path.join(directory, file))
  } catch {
    return []
  }
}

const PAD_WORD: Partial<Record<PadId, string>> = {
  kick: 'kick',
  snare: 'snare',
  closedHat: 'hat',
  openHat: 'open hat',
}

/**
Audio to listen to: the recording, its rate, where in the loop its first
sample falls, and the name to call it.
*/
type Listened = {
  audio: Float32Array
  rate: number
  startTick: number
  name: string
}

/**
The track a conversion goes on, and the kind of sound it plays.
*/
type Target = { track: number; kind: TrackKind }

/**
The Convert screen: pick a WAV file or the microphone, and turn what it
hears into notes, chords, a beat or a drum kit for the selected track; or
pick a MIDI file and bring its notes onto the track.
*/
export class Converter implements ConvertControls {
  private sourceIndex = 0
  private bars: (typeof BAR_CHOICES)[number] = 2
  private drumTarget: DrumTarget = 'beat'
  private snap: 'scale' | 'chromatic' = 'scale'
  private status: string | undefined
  private busy = false
  /**
  The conversion running on the worker, which Esc cancels.
  */
  private working: AbortController | undefined
  private capture: Capture | undefined
  private finishRecording: (() => void) | undefined
  private snapshot: ConvertState = { items: [], status: undefined, busy: false }
  private files: string[] = []
  /**
  The part of a MIDI file to bring in, among the ones that fit the track;
  undefined starts on the one named for the track. One past the last
  brings in every part.
  */
  private part: number | undefined
  private partFor = ''
  private midi:
    | {
        file: string
        modified: number
        read: MidiFile | Error
        checked: number
      }
    | undefined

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

  /**
  What quitting now would lose: a take being recorded (or counted in), or
  a recording or file being turned into notes, hits or a kit. Undefined
  when nothing is under way.
  */
  activity = (): ConvertActivity | undefined =>
    this.capture === undefined
      ? this.busy
        ? 'converting'
        : undefined
      : 'recording'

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

      case 'part': {
        // One part, or every part as the last choice.
        const { parts } = this.midiChoice()
        const count = parts.length + 1
        if (parts.length > 1) {
          this.part = (this.partIndex(parts) + direction + count) % count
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
    // A file or a take sets the loop's length when there's none, and the
    // first take sets it when it closes, so it waits.
    if (this.band.looper.state === 'first') {
      this.setStatus(
        source === MICROPHONE
          ? 'Close the loop first, then record'
          : 'Close the loop first, then bring the file in'
      )
      return
    }

    if (source === undefined) {
      this.setStatus(
        'No WAV or MIDI files in this folder and no microphone recorder found. Start tBand with --convert file.wav, or install SoX for the microphone.'
      )
      return
    }

    if (source === MICROPHONE) {
      this.recordMicrophone()
      return
    }

    if (isMidiFile(source)) {
      this.setStatus(this.importMidi(source))
      return
    }

    const name = path.basename(source, path.extname(source))
    const { worker } = this.options
    if (worker !== undefined) {
      void this.readOnWorker(worker, source, name)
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

    this.process(audio, rate, 0, name)
  }

  /**
  Esc while converting on the worker: stop, and say so. Returns whether
  there was anything to stop.
  */
  cancel = (): boolean => {
    if (this.working === undefined) {
      return false
    }

    this.working.abort()
    this.working = undefined
    this.busy = false
    this.setStatus('Stopped converting')
    this.emit()
    return true
  }

  private async readOnWorker(
    worker: ConvertWorker,
    source: string,
    name: string
  ): Promise<void> {
    const working = new AbortController()
    this.working = working
    this.busy = true
    this.setStatus(`Reading ${name}… (Esc stops)`)
    this.emit()
    const read = await worker.run(
      'readWav',
      { file: source },
      { signal: working.signal }
    )
    if (working.signal.aborted) {
      return
    }

    if (!read.ok) {
      this.working = undefined
      this.busy = false
      this.setStatus(`Couldn't read ${path.basename(source)}: ${read.error}`)
      this.emit()
      return
    }

    this.working = undefined
    this.busy = false
    this.process(read.value.data, read.value.sampleRate, 0, name)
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
    const { worker } = this.options
    if (worker !== undefined) {
      void this.listenOnWorker(worker, { audio, rate, startTick, name })
      return
    }

    this.setStatus(`Listening to ${name}…`)
    // Let the screen show the message before the work starts.
    setTimeout(() => {
      void this.listenHere({ audio, rate, startTick, name }, { track, kind })
    }, 20)
  }

  /**
  `process` without a worker: all of it here, holding the screen until it's
  done.
  */
  private async listenHere(listened: Listened, target: Target): Promise<void> {
    try {
      this.setStatus(
        // A first take started meanwhile has no loop length yet to fit.
        this.band.looper.state === 'first'
          ? 'Close the loop first, then bring it in'
          : await this.convert(listened, target)
      )
    } catch (error) {
      this.setStatus(`Converting failed: ${(error as Error).message}`)
    } finally {
      this.busy = false
      this.emit()
    }
  }

  /**
  `process` with the listening on the worker: the keys and the sound go on,
  and Esc stops it. The result goes on the track that was selected when it
  started.
  */
  private async listenOnWorker(
    worker: ConvertWorker,
    listened: Listened
  ): Promise<void> {
    const { audio, rate, startTick, name } = listened
    const { band } = this
    const { track } = band
    const { kind } = band.trackState.sound
    const working = new AbortController()
    this.working = working
    this.setStatus(`Listening to ${name}… (Esc stops)`)
    this.emit()
    const placement = this.placement(startTick)
    const heard = this.heardOf(audio, rate, kind, placement)
    const analysed = await worker.run(
      'analyse',
      // Only the part listened to is sent.
      {
        audio: ownBuffer(heard),
        rate,
        what: kind === 'drums' ? 'hits' : 'notes',
      },
      { signal: working.signal }
    )
    if (working.signal.aborted) {
      return
    }

    try {
      if (!analysed.ok) {
        this.setStatus(`Converting failed: ${analysed.error}`)
      } else if (band.looper.state === 'first') {
        this.setStatus('Close the loop first, then bring it in')
      } else {
        // A kit is written and read back on the worker too, and Esc can
        // still stop it, so the work isn't over yet.
        const result = await this.convert(
          listened,
          { track, kind },
          {
            analysed: analysed.value,
            onWorker: { worker, signal: working.signal },
          }
        )
        if (working.signal.aborted) {
          return
        }

        this.setStatus(result)
      }
    } catch (error) {
      if (working.signal.aborted) {
        return
      }

      this.setStatus(`Converting failed: ${(error as Error).message}`)
    } finally {
      if (this.working === working) {
        this.working = undefined
        this.busy = false
        this.emit()
      }
    }
  }

  private placement(startTick: number): Placement {
    const { song } = this.band
    return {
      startTick,
      tempo: song.tempo,
      loopTicks: song.loopTicks,
      grid: quantizeTicks(song.quantize),
      ...(this.options.maxBars !== undefined && {
        maxBars: this.options.maxBars,
      }),
    }
  }

  /**
  The part of a recording that is listened to. A kit alone places no hits,
  so it can use all of the recording.
  */
  private heardOf(
    audio: Float32Array,
    rate: number,
    kind: TrackKind,
    placement: Placement
  ): Float32Array {
    return kind === 'drums' && this.drumTarget === 'kit'
      ? audio
      : fitRecording(audio, rate, placement)
  }

  private async convert(
    { audio, rate, startTick, name }: Listened,
    { track, kind }: Target,
    {
      analysed,
      onWorker,
    }: {
      analysed?: Analysis
      onWorker?: { worker: ConvertWorker; signal: AbortSignal }
    } = {}
  ): Promise<string> {
    const { band } = this
    const { song } = band
    const placement: Placement = {
      startTick,
      tempo: song.tempo,
      loopTicks: song.loopTicks,
      grid: quantizeTicks(song.quantize),
      ...(this.options.maxBars !== undefined && {
        maxBars: this.options.maxBars,
      }),
    }
    const label = band.trackLabel(track)
    // A kit alone places no hits, so it can use all of the recording.
    const heard =
      kind === 'drums' && this.drumTarget === 'kit'
        ? audio
        : fitRecording(audio, rate, placement)
    const cut = heard.length < audio.length
    if (kind === 'drums') {
      const analysis = analysed ?? analyse(heard, rate, 'hits')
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
        const kitName = this.uniqueKitName(`${name} kit`)
        const directory = path.join(kitsDirectory('drums'), slug(kitName))
        const sound: Sound = {
          ...cloneSound(LIBRARY.drums[0]!),
          name: kitName,
          description: `Made from ${name}`,
          drumKit: kitName,
          pads: {},
          user: true,
        }
        const input: KitInput = {
          hits,
          audio,
          rate,
          analysisRate: analysis.analysisRate,
          directory,
          file: userKitFile(sound),
          text: userKitText(sound),
        }
        let kit: BuiltKit
        if (onWorker === undefined) {
          kit = buildKit(input)
        } else {
          this.setStatus(`${found} Writing the kit "${kitName}"… (Esc stops)`)
          this.emit()
          // Nothing here needs the recording after this, so it is moved to
          // the thread rather than copied.
          const sent = { ...input, audio: ownBuffer(audio) }
          const built = await onWorker.worker.run('makeKit', sent, {
            signal: onWorker.signal,
            transfer: [sent.audio.buffer as ArrayBuffer],
          })
          if (!built.ok) {
            // Stopped with Esc: cancel has said so.
            return built.reason === 'cancelled'
              ? 'Stopped converting'
              : `Couldn't make the kit: ${built.error}`
          }

          kit = built.value
        }

        // The kit plays its WAVs as they were read back on the worker, and
        // the first built-in kit on the pads it has no hit for, as a folder
        // loaded with --samples does; the kit list won't read it again.
        addSampleSet({
          name: kitName,
          sounds: { ...kitSounds(KITS[0]!).sounds, ...kit.sounds },
        })
        markSamplesLoaded(directory)
        band.selectTrack(track)
        band.setSound(sound)
        hits = hits.map((hit, index) => ({
          ...hit,
          pad: kit.pads[index] ?? hit.pad,
        }))
        const pads = PADS.filter((pad) => kit.made.includes(pad.id)).map(
          (pad) => pad.name.toLowerCase()
        )
        parts.push(`Made the kit "${kitName}" (${pads.join(', ')}).`)
      }

      if (this.drumTarget !== 'kit') {
        const converted = { ...hitsToEvents(hits, placement), cut }
        band.looper.addLayer(track, converted.events, converted.loopTicks)
        parts.push(
          `Added the beat to ${label} as a new layer; Backspace undoes it.`
        )
        const outside = leftOut(converted, 'hit')
        if (outside !== '') {
          parts.push(outside)
        }
      }

      band.changed()
      return parts.join(' ')
    }

    const analysis = analysed ?? analyse(heard, rate, 'notes')
    if (analysis.notes.length === 0) {
      return "Didn't hear any clear notes. Hum or sing one note at a time, close to the mic."
    }

    const converted = {
      ...notesToEvents(
        analysis.notes,
        kind,
        {
          key: song.key,
          scale: song.scale,
          octave: band.song.tracks[track]!.octave,
          snap: this.snap,
        },
        placement
      ),
      cut,
    }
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
    const dropped = leftOut(converted, kind === 'chords' ? 'chord' : 'note')
    return `Added ${what}${range} to ${label} as a new layer; Backspace undoes it.${dropped === '' ? '' : ` ${dropped}`}`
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
      // A bar to count in, then the recording. Clicks are queued in engine
      // frames, which are heard frames too: the take starts when the player
      // hears the fifth click, not when it is rendered.
      const beat = framesPerTick * 96
      const countIn = engine.frame + Math.round(rate * 0.3)
      lengthTicks = this.bars * BAR_TICKS
      startFrame = countIn + 4 * beat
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
          `Get ready: recording starts in ${plural(beats, 'beat')}. ${keyLabel('record')} cancels.`
        )
      } else if (heard < startFrame + lengthFrames + Math.round(rate * 0.15)) {
        const bar = Math.min(
          lengthTicks / BAR_TICKS,
          Math.floor((heard - startFrame) / (framesPerTick * BAR_TICKS)) + 1
        )
        this.setStatus(
          `● Recording bar ${bar} of ${lengthTicks / BAR_TICKS}. ${keyLabel('record')} stops early.`
        )
      } else {
        finish(false)
      }
    }, 100)
  }

  /**
  The MIDI file at `file`, read once until it changes, or why it can't be
  read.
  */
  private readMidiFile(file: string): MidiFile | Error {
    // The screen asks on every frame: look at the file at most once a
    // second, not on every draw.
    const now = Date.now()
    if (this.midi?.file === file && now - this.midi.checked < 1000) {
      return this.midi.read
    }

    let modified: number
    try {
      modified = fs.statSync(file).mtimeMs
    } catch (error) {
      return error as Error
    }

    if (this.midi?.file !== file || this.midi.modified !== modified) {
      let read: MidiFile | Error
      try {
        read = readMidi(fs.readFileSync(file))
      } catch (error) {
        read = error as Error
      }

      this.midi = { file, modified, read, checked: now }
    }

    this.midi.checked = now
    return this.midi.read
  }

  /**
  The MIDI file the Convert screen points at and the parts of it that fit
  the selected track.
  */
  private midiChoice(): {
    file: MidiFile | Error | undefined
    parts: MidiPart[]
  } {
    const source = this.sources()[this.sourceIndex]
    if (source === undefined || !isMidiFile(source)) {
      return { file: undefined, parts: [] }
    }

    const { kind } = this.band.trackState.sound
    // Another file or another kind of track starts on its own best part.
    const choice = `${source}\u0000${kind}`
    if (choice !== this.partFor) {
      this.partFor = choice
      this.part = undefined
    }

    const file = this.readMidiFile(source)
    return {
      file,
      parts: file instanceof Error ? [] : partsFor(midiParts(file), kind),
    }
  }

  private partIndex(parts: readonly MidiPart[]): number {
    return Math.min(
      parts.length,
      this.part ?? defaultPart(parts, this.band.trackState.sound.kind)
    )
  }

  /**
  Bring the chosen part of a MIDI file onto the selected track as a new
  layer. Returns what happened, for the status line.
  */
  private importMidi(source: string): string {
    const { band } = this
    const { song, track } = band
    const { kind } = band.trackState.sound
    const name = path.basename(source)
    const { file, parts } = this.midiChoice()
    if (file === undefined) {
      return `Couldn't read ${name}`
    }

    if (file instanceof Error) {
      return `Couldn't read ${name}: ${file.message}`
    }

    if (parts.length === 0) {
      return file.notes.length === 0
        ? `${name} has no notes in it.`
        : kind === 'drums'
          ? `${name} has no drums (channel 10) for the drums track. Pick another track (1-4) to bring its notes in.`
          : `${name} only has drums (channel 10). Pick the drums track (1) to bring them in.`
    }

    const index = this.partIndex(parts)
    const notes =
      index === parts.length
        ? parts.flatMap((part) => part.notes)
        : parts[index]!.notes
    const imported = midiToEvents(file, notes, kind, {
      key: song.key,
      scale: song.scale,
      snap: this.snap,
      loopTicks: song.loopTicks,
      grid: quantizeTicks(song.quantize),
      ...(this.options.maxBars !== undefined && {
        maxBars: this.options.maxBars,
      }),
    })
    if (imported.events.length === 0) {
      return imported.unknown > 0
        ? `None of the ${plural(imported.unknown, 'drum note')} in ${name} is one of tBand's pads.`
        : `Nothing in ${name} falls inside the loop's ${plural(song.loopTicks / BAR_TICKS, 'bar')}.`
    }

    const label = band.trackLabel(track)
    const word = kind === 'drums' ? 'hit' : kind === 'chords' ? 'chord' : 'note'
    const hadLoop = song.loopTicks > 0
    band.looper.addLayer(track, imported.events, imported.loopTicks)
    band.changed()
    const said: string[] = []
    const flats = usesFlats(song.key)
    const all = imported.events.flatMap((event) => event.notes ?? [])
    const range =
      all.length > 0
        ? ` (${noteName(Math.min(...all), flats)} to ${noteName(Math.max(...all), flats)})`
        : ''
    said.push(
      `Added ${plural(imported.events.length, word)}${range} to ${label} as a new layer; Backspace undoes it.`
    )
    const bars = plural(imported.loopTicks / BAR_TICKS, 'bar')
    if (!hadLoop) {
      said.push(`The loop is ${bars}, as in the file.`)
    }

    if (imported.dropped > 0) {
      said.push(
        `Left out ${plural(imported.dropped, 'note')} past the loop's ${bars}.`
      )
    }

    if (imported.unknown > 0) {
      said.push(
        `Left out ${plural(imported.unknown, 'drum note')} with no pad here.`
      )
    }

    if (file.tempo !== undefined && Math.abs(file.tempo - song.tempo) >= 0.5) {
      said.push(
        `The file is at ${Math.round(file.tempo)} BPM; the song stays at ${song.tempo}.`
      )
    }

    return said.join(' ')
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
    const recordings = sourceFiles(recordingsDirectory(), false)
      .toSorted()
      .toReversed()
    this.files = [
      ...(this.options.files ?? []).map((file) => path.resolve(file)),
      ...sourceFiles(this.options.directory ?? process.cwd()).toSorted(),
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
      sourceText = 'no WAV or MIDI files here (try --convert file.wav)'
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
    if (source !== undefined && isMidiFile(source)) {
      return [...items, ...this.midiItems(kind, band.song.key, band.song.scale)]
    }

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

    const enter = keyLabel('record')
    let go = `press ${enter} to convert`
    if (this.finishRecording) {
      go = `press ${enter} to stop`
    } else if (source === MICROPHONE) {
      go = `press ${enter} to record, then convert`
    }

    items.push({
      id: 'go',
      label: 'Go',
      value: `${go} (onto ${band.trackLabel(band.track)})`,
    })
    return items
  }

  /**
  The Convert screen's lines for a MIDI file: which part, the snap, and Go.
  */
  private midiItems(
    kind: TrackKind,
    key: Key,
    scale: ScaleMode
  ): ConvertItem[] {
    const { file, parts } = this.midiChoice()
    const items: ConvertItem[] = []
    let part: string
    if (file instanceof Error) {
      part = `can't read it: ${file.message}`
    } else if (parts.length === 0) {
      part =
        kind === 'drums' ? 'no drums in this file' : 'only drums in this file'
    } else {
      const index = this.partIndex(parts)
      const chosen = parts[index]
      const what =
        chosen === undefined
          ? `every part (${plural(parts.length, 'part')})`
          : `${chosen.name}, ${plural(chosen.notes.length, kind === 'drums' ? 'hit' : 'note')}`
      part =
        parts.length > 1
          ? `${what}  (${index + 1}/${parts.length + 1}, ← → for more)`
          : what
    }

    items.push({ id: 'part', label: 'Part', value: part })
    if (kind !== 'drums') {
      items.push({
        id: 'snap',
        label: 'Snap notes',
        value:
          this.snap === 'scale'
            ? `to ${keyName(key)} ${scale}`
            : 'off: as in the file',
      })
    }

    items.push({
      id: 'go',
      label: 'Go',
      value: `press ${keyLabel('record')} to bring it in (onto ${this.band.trackLabel(this.band.track)})`,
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
