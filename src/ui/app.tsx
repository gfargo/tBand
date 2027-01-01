import { NOTE_EDIT_HINTS } from '@gfargo/tsoundkit/note-edit'
import { useApp, useInput, useWindowSize } from 'ink'
import React, {
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
} from 'react'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import {
  Box,
  HelpScreen,
  MessageLine,
  Text,
  useFxState,
  useMessages,
} from '@gfargo/tsoundkit/ink'
import { followJam } from '@gfargo/tsoundkit/jam'
import type { MidiInput } from '@gfargo/tsoundkit/midi-input'
import type { SetPickerState } from '@gfargo/tsoundkit/sample-sets'
import { SetPicker } from '@gfargo/tsoundkit/set-picker'
import { isTooSmall, TooSmallScreen } from '@gfargo/tsoundkit/too-small'
import type { SoundState } from '@gfargo/tsoundkit/header'
import { DEFAULT_VELOCITY, type Band } from '../band/band.js'
import { controllerShow } from '../band/lights.js'
import { SYNC_APP, type BandSync } from '../band/sync.js'
import type { Converter } from '../convert/converter.js'
import { TRACK_KINDS, type SampleMode } from '../engine/patch.js'
import { keyName } from '../music/theory.js'
import { DEFAULT_FRAME_RATE } from '../settings.js'
import type { Looper } from '../song/looper.js'
import type { Song } from '../song/song.js'
import ConvertPanel from './convert-panel.js'
import { Controls, MINIMUM, sceneRows, type View } from './controls.js'
import { fitText } from './fit.js'
import Header from './header.js'
import { helpOf } from './help.js'
import Keyboard from './keyboard.js'
import { BAND_KEYS, keyLabel, layoutKey, layoutShiftKey } from './keys.js'
import LayersPanel from './layers-panel.js'
import PianoRoll, {
  rollHeight,
  rollNotes,
  type RollKind,
  type RollNote,
} from './piano-roll.js'
import {
  EMPTY_ROLL_ROWS,
  placeRoll,
  ROLL_GAP,
  TALL_KEYS_ROWS,
  type RollPlacement,
  type RollSetting,
} from './roll-layout.js'
import ScenesPanel from './scenes-panel.js'
import { songItemRuns } from './song-items.js'
import SongPanel from './song-panel.js'
import SoundPanel from './sound-panel.js'
import { ink, TRACK_COLOR } from './theme.js'
import Tracks, { laneCellsFor } from './tracks.js'

export type { View } from './controls.js'
export { laneCellsFor } from './tracks.js'

export type AppProps = {
  readonly band: Band
  readonly converter?: Converter
  readonly initialView?: View
  /**
  Where the piano roll starts: below or beside the keys, or off.
  */
  readonly initialRoll?: RollSetting
  /**
  The roll was moved: keep the choice (the `roll` setting).
  */
  readonly onRoll?: (setting: RollSetting) => void
  readonly onQuit?: () => void
  /**
  The link to the other apps, with `--sync`.
  */
  readonly sync?: Pick<BandSync, 'part'> & Partial<Pick<BandSync, 'link'>>
  /**
  The MIDI keyboards that play the selected track (`--midi`).
  */
  readonly midi?: Pick<MidiInput, 'listen' | 'devices'> &
    Partial<Pick<MidiInput, 'followsActive' | 'setActive' | 'show'>>
  /**
  The send to tFx, unless --no-fx: the header says so while it's linked.
  */
  readonly fx?: Parameters<typeof useFxState>[0]
  /**
  How many times a second the screen redraws while the band plays (the
  `frameRate` setting).
  */
  readonly frameRate?: number
}

export { MIN_COLUMNS, MIN_ROWS } from './controls.js'

/**
The id of a problem with MIDI, which goes once a device connects.
*/
export const MIDI_PROBLEM = 'midi'

/**
What Enter does next on the play screen, as the looper stands now. After
the first loop closes the looper keeps recording on top, so Enter then
stops recording rather than starting it.
*/
export const recordHint = (looper: Pick<Looper, 'state' | 'hasLoop'>) => {
  const key = keyLabel('record')
  switch (looper.state) {
    case 'armed': {
      return `${key} cancel`
    }

    case 'first': {
      return `${key} close loop`
    }

    case 'overdub': {
      return `${key} stop rec`
    }

    case 'playing': {
      return `${key} overdub`
    }

    case 'stopped': {
      return looper.hasLoop ? `${key} overdub` : `${key} rec`
    }
  }
}

/**
Each screen's footer, with tBand's own keys as the keyboard layout has them.
*/
const footers = (): Record<Exclude<View, 'song'>, string> => {
  const enter = keyLabel('record')
  const kit = `${layoutKey(',')} ${layoutKey('.')} kit`
  return {
    play: `${keyLabel('playStop')} play  ⌫ take back  Tab screen  ${kit}  ${layoutKey('o')} sound  ${layoutKey('k')} song  ${layoutKey(';')} layers  ${keyLabel('help')} help`,
    sound: `↑↓ choose  ←→ change (⇧ more)  { } section  ${layoutKey('l')} reset  ${kit}  Tab screen  Esc back`,
    convert: `↑↓ choose  ←→ change  ${enter} go  Tab screen  Esc back`,
    layers: `↑↓ choose  ${enter} mute  ← → off, on  Delete remove  Tab screen  Esc back`,
    scenes: `↑↓ choose  ${enter} go / add  Delete remove  ⌫ take back  ${layoutShiftKey("'")} next  Esc back`,
  }
}

/**
The footer while the sample sets are open.
*/
export const setsFooter = (any: boolean): string =>
  any ? '↑↓ choose  Enter load  ` or Esc close' : '` or Esc close'

/**
The Scenes screen's footer for a line `room` wide. ↑↓ go before ⌫, as the
list shows which scene is chosen.
*/
export const scenesFooter = (room: number): string => {
  const { scenes } = footers()
  const next = `  ${layoutShiftKey("'")} next`
  const choices = [
    scenes,
    scenes.replace(next, ''),
    scenes.replace('↑↓ choose  ', '').replace(next, ''),
    '↑↓ choose  Enter go / add  Delete remove  Esc back',
  ]
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
The Song screen's footer for a line `room` wide, on row `item`. Enter runs
only the rows that do something (save, open, export); on a setting it does
nothing, so the footer leaves it out there. ⌫ takes back key changes here;
in the narrowest windows the footer says only that it takes back.
*/
export const songFooter = (room: number, item = 0): string => {
  const runs = songItemRuns(item)
  const song = runs
    ? '↑↓ choose  Enter run  ⌫ take back key  Esc back'
    : '↑↓ choose  ←→ change  ⌫ take back key  Esc back'
  const choices = [
    song,
    song.replace('⌫ take back key', '⌫ take back'),
    song.replace('  ⌫ take back key', ''),
  ]
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
The Song screen's footer while the song list or the name line is open, for
a line `room` wide.
*/
export const typingFooter = (
  what: 'browse' | 'rename',
  room: number
): string => {
  const choices =
    what === 'browse'
      ? [
          'Type to filter  ↑↓ choose  Enter open  ⌫ erase  Esc back',
          'Type to filter  ↑↓ choose  Enter open  Esc back',
        ]
      : [
          'Type a name  Enter rename  ⌫ erase  Ctrl+U clear  Esc keep',
          'Type a name  Enter rename  Esc keep',
        ]
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
The Layers screen's footer for a line `room` wide. A track with no layers
yet has nothing to choose, mute or remove.
*/
export const layersFooter = (room: number, empty = false): string => {
  if (empty) {
    return 'Tab screen  Esc back'
  }

  const { layers } = footers()
  const choices = [
    layers,
    layers.replace('  ← → off, on', ''),
    '↑↓ choose  Enter mute  Delete remove  Esc back',
  ]
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
The play screen's footer for a line `room` wide: every key when it fits,
else the main ones. What fits is judged by the longest Enter hint, so the
footer doesn't change shape as the looper moves on.
*/
export const playFooter = (
  looper: Pick<Looper, 'state' | 'hasLoop'>,
  room: number
): string => {
  const hint = recordHint(looper)
  const longest = `${keyLabel('record')} close loop`.length + 2
  const { play } = footers()
  if (longest + play.length <= room) {
    return `${hint}  ${play}`
  }

  const short = `${keyLabel('playStop')} play  ⌫ take back  Tab screen  ${keyLabel('help')} help`
  return longest + short.length <= room
    ? `${hint}  ${short}`
    : `${hint}  ${short.replace('  Tab screen', '')}`
}

/**
The Sound screen's footer for a line `room` wide, dropping the keys that
work everywhere first.
*/
export const soundFooter = (drums: boolean, room: number): string => {
  const { sound } = footers()
  const full = drums
    ? sound.replace('Esc back', () => `${layoutKey('p')} hear pad  Esc back`)
    : sound
  const kit = `  ${layoutKey(',')} ${layoutKey('.')} kit  Tab screen`
  const choices = [
    full,
    full.replace(kit, ''),
    full.replace(kit, '').replace(' (⇧ more)', ''),
    `↑↓ choose  ←→ change  { } section  ${layoutKey('l')} reset  Esc back`,
  ]
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
Call `redraw` `frameRate` times a second while anything moves (the
playhead, meters, the beats counted down while play waits for the bar), and
not at all when everything is still. A change to the band redraws at once,
or at the next frame when the last redraw was less than a frame ago, so a
burst of changes draws once. Returns a function that stops it.
*/
export const animate = (
  band: Band,
  frameRate: number,
  redraw: () => void
): (() => void) => {
  const frame = 1000 / frameRate
  let last = -Infinity
  let waiting: ReturnType<typeof setTimeout> | undefined
  const draw = () => {
    waiting = undefined
    last = performance.now()
    redraw()
  }

  const changed = () => {
    if (waiting !== undefined) {
      return
    }

    const wait = last + frame - performance.now()
    if (wait <= 0) {
      draw()
    } else {
      waiting = setTimeout(draw, wait)
    }
  }

  const stop = band.listen(changed)
  const timer = setInterval(() => {
    const meters = band.engine.tracks.some((track) => track.meter > 0.002)
    // Running covers waiting for the bar: its count changes once a beat,
    // and even the slowest frame rate draws more often than that.
    if (meters || band.looper.running || band.looper.state === 'armed') {
      changed()
    }
  }, frame)
  return () => {
    clearInterval(timer)
    clearTimeout(waiting)
    stop()
  }
}

const useAnimation = (band: Band, frameRate: number): void => {
  const [, bump] = useReducer((count: number) => count + 1, 0)
  useEffect(() => animate(band, frameRate, bump), [band, frameRate])
}

/**
Play from the MIDI devices, and say when one comes or goes. Returns the
names of those plugged in.
*/
const useMidi = (
  midi: AppProps['midi'],
  band: Band,
  controls: Controls
): readonly string[] => {
  const [devices, setDevices] = useState(() => midi?.devices ?? [])
  useEffect(
    () =>
      midi?.listen({
        event(event) {
          controls.handleMidi(event)
        },
        devices({ connected, gone }) {
          setDevices([...midi.devices])
          if (gone.length > 0) {
            // Nothing says where its wheel went.
            band.bend(0)
          }

          band.resolve(MIDI_PROBLEM)
          band.news(
            [
              connected.length > 0 && `${connected.join(', ')} connected`,
              gone.length > 0 && `${gone.join(', ')} unplugged`,
            ]
              .filter((text) => text !== false)
              .join('; ')
          )
        },
        problem(text) {
          band.problem(text, { id: MIDI_PROBLEM })
        },
      }),
    [midi, band, controls]
  )
  return devices
}

export default function App({
  band,
  converter,
  initialView = 'play',
  initialRoll,
  onRoll,
  onQuit,
  sync,
  midi,
  fx,
  frameRate = DEFAULT_FRAME_RATE,
}: AppProps) {
  const fxState = useFxState(fx)
  const { exit, suspendTerminal } = useApp()
  const controls = useMemo(
    () =>
      new Controls({
        band,
        initialView,
        initialRoll,
        onRoll,
        convert: converter,
        placeRoll: (setting, room) =>
          rollPlacement(band, setting, room.width, room.height).kind,
        onQuit() {
          onQuit?.()
          exit()
        },
        onSuspend() {
          suspendToShell(suspendTerminal).catch((error: unknown) => {
            band.say(
              error instanceof CannotSuspendError
                ? `${error.message}: this terminal has no job control`
                : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
            )
          })
        },
      }),
    // The first view only matters at start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [band, converter]
  )
  const state = useSyncExternalStore(controls.subscribe, controls.getState)
  const convertState = useSyncExternalStore(
    converter?.subscribe ?? noSubscribe,
    converter?.getState ?? noState
  )
  useAnimation(band, frameRate)
  const { columns, rows } = useWindowSize()
  useEffect(
    () => () => {
      controls.dispose()
    },
    [controls]
  )
  useInput((input, key) => {
    controls.handleInput(input, key)
  })

  const midiDevices = useMidi(midi, band, controls)
  // A controller's buttons work the loop, and in a jam pick the app it plays.
  useEffect(() => {
    const jam = sync?.link?.jam
    if (jam?.setKey !== undefined) {
      band.onShareKey((name) => {
        jam.setKey?.(name)
      })
    }
  }, [sync, band])
  useEffect(
    () =>
      followJam({
        app: SYNC_APP,
        input: midi,
        link: sync?.link?.jam,
        button(button) {
          controls.pressButton(button)
        },
        playing: () => band.looper.running,
        held: {
          undo() {
            controls.clearHeld()
          },
          quantize() {
            band.holdQuantize()
          },
        },
        stop() {
          band.stop()
        },
        changed({ active, app }) {
          band.setPlaying(app, active)
        },
        level(text) {
          band.say(text)
        },
        key(text) {
          band.followPlayKey()
          band.say(text)
        },
        levelKnobs: true,
        sounding: () => band.engine.notes,
      }),
    [midi, sync, band, controls]
  )

  const width = columns > 0 ? columns : 80
  const height = rows > 0 ? rows : 24
  useEffect(() => {
    controls.setRoom({ width, height })
  }, [controls, width, height])
  const { song, looper } = band
  // The controller's screen says what the band is doing, and its pads which
  // drums they play.
  const { muted } = band.engine
  const trackKind = TRACK_KINDS[band.track]!
  const songName = `${keyName(song.key)} ${song.scale}`
  const soundName = band.trackState.sound.name
  useEffect(() => {
    midi?.show?.(
      controllerShow({
        loop: looper.state,
        muted,
        song: songName,
        track: trackKind,
        sound: soundName,
      })
    )
  }, [midi, looper.state, muted, songName, trackKind, soundName])
  // The help's room: all but the header, message and footer lines.
  const help = {
    width: width - 2,
    height: height - 3,
    mode: state.mode,
    synced: sync !== undefined,
    midi: midiDevices,
    quantize: song.quantize,
    problems: band.recallProblems(),
  }
  const helped = helpOf(help)
  const { pages } = helped
  useEffect(() => {
    controls.setHelpPages(pages)
  }, [controls, pages])
  if (isTooSmall({ columns: width, rows: height }, MINIMUM)) {
    return (
      <TooSmallScreen
        app="tBand"
        columns={width}
        rows={height}
        minimum={MINIMUM}
        keys={BAND_KEYS}
        keepsGoing={looper.running ? 'The loop keeps playing.' : undefined}
      />
    )
  }

  const narrow = width < 76
  const frame = band.heard()
  const position = looper.position(frame)
  // Header, loop bar, gap, 4 lanes, gap, (panel), message, footer: every
  // row, so the footer sits on the last line with the help open or shut.
  const panelHeight = playPanelHeight(height)
  // Name, gap, kit, lane, meter, mute and solo, layers ("3/4 layers").
  const laneSpace =
    width - 2 - 10 - 1 - (narrow ? 0 : 13) - 2 - 3 - (narrow ? 0 : 11) - 2
  const laneWidth = laneCellsFor(song.loopTicks / 384, laneSpace)
  let panel: React.ReactNode
  if (state.showHelp) {
    panel = <HelpScreen {...helped.screen(state.helpPage)} />
  } else if (state.sets === undefined) {
    panel = undefined
  } else {
    panel = (
      <SetsPanel
        band={band}
        state={state.sets}
        width={width - 2}
        height={panelHeight}
      />
    )
  }

  if (panel === undefined) {
    switch (state.view) {
      case 'sound': {
        panel = (
          <SoundPanel
            band={band}
            selected={state.soundParameter}
            pad={state.pad}
            height={panelHeight}
            width={width - 2}
          />
        )
        break
      }

      case 'song': {
        panel = (
          <SongPanel
            band={band}
            selected={state.songItem}
            height={panelHeight}
            width={width - 2}
            browser={state.browser}
            naming={state.naming}
          />
        )
        break
      }

      case 'convert': {
        panel = converter ? (
          <ConvertPanel
            width={width - 2}
            items={convertState.items}
            selected={Math.min(
              state.convertItem,
              convertState.items.length - 1
            )}
            status={convertState.status}
            busy={convertState.busy}
          />
        ) : (
          <Text>Converting needs the analysis module.</Text>
        )
        break
      }

      case 'layers': {
        panel = (
          <LayersPanel
            band={band}
            selected={controls.selectedLayer()}
            height={panelHeight}
            width={width - 2}
          />
        )
        break
      }

      case 'scenes': {
        panel = (
          <ScenesPanel
            band={band}
            rows={sceneRows(band)}
            selected={controls.selectedSceneRow()}
            height={panelHeight}
          />
        )
        break
      }

      case 'play': {
        panel = (
          <PlayPanel
            band={band}
            placement={rollPlacement(band, state.roll, width, height)}
            width={width - 2}
            position={position}
          />
        )
        break
      }
    }
  }

  return (
    <Box flexDirection="column" paddingX={1} height={height}>
      <Header
        width={width - 2}
        state={looper.state}
        tempo={song.tempo}
        songKey={keyName(song.key)}
        scale={song.scale}
        quantize={song.quantize}
        metronome={song.metronome}
        sound={soundState(band)}
        midi={midiDevices}
        playingOn={band.playingOn}
        muted={band.engine.muted}
        fx={fxState}
        wait={band.playWait(HEADER_WAIT_ROOM, frame)}
        sync={sync === undefined ? undefined : () => sync.part()}
      />
      {state.showHelp ? (
        <Box flexDirection="column" height={height - 3} overflow="hidden">
          {panel}
        </Box>
      ) : (
        <>
          <LoopBar
            band={band}
            position={position}
            width={width - 2}
            frame={frame}
            synced={sync !== undefined}
          />
          <Text> </Text>
          <Tracks
            band={band}
            position={position}
            laneWidth={laneWidth}
            narrow={narrow}
          />
          <Text> </Text>
          <Box flexDirection="column" height={panelHeight} overflow="hidden">
            {panel}
          </Box>
        </>
      )}
      <MessageText band={band} state={state} width={width - 2} frame={frame} />
      <Text dimColor wrap="truncate-end">
        {state.showHelp
          ? helped.footer(width - 2)
          : footerFor(band, state, width - 2)}
      </Text>
    </Box>
  )
}

/**
The message line, from the band's shared `MessageBoard`: the newer of the
notice (a question waiting for its second press in the wait colour, a scene
counting down to its bar) and the newest problem standing, with "!", until
Esc hides it.
*/
function MessageText({
  band,
  state,
  width,
  frame,
}: {
  readonly band: Band
  readonly state: ReturnType<Controls['getState']>
  readonly width: number
  readonly frame: number
}) {
  const shown = useMessages(band.messages)
  if (shown?.kind === 'problem') {
    return <MessageLine message={shown} width={width} />
  }

  const message = band.messageAt(width, frame)

  return (
    <Text
      wrap="truncate-end"
      color={state.confirm === undefined ? undefined : ink('yellow')}
    >
      {message ?? ' '}
    </Text>
  )
}

const fitFirst = (choices: readonly string[], room: number): string =>
  choices.find((text) => text.length <= room) ?? choices.at(-1)!

/**
The footer under a screen, for a line `room` wide.
*/
const footerFor = (
  band: Band,
  state: ReturnType<Controls['getState']>,
  room: number
): string => {
  if (state.sets !== undefined) {
    return setsFooter(state.sets.sets.length > 0)
  }

  switch (state.view) {
    case 'sound': {
      return soundFooter(band.trackState.sound.kind === 'drums', room)
    }

    case 'play': {
      return band.editor.active
        ? fitFirst(NOTE_EDIT_HINTS, room)
        : playFooter(band.looper, room)
    }

    case 'layers': {
      return layersFooter(room, band.trackState.layers.length === 0)
    }

    case 'scenes': {
      return scenesFooter(room)
    }

    case 'song': {
      if (state.browser !== undefined) {
        return typingFooter('browse', room)
      }

      return state.naming === undefined
        ? songFooter(room, state.songItem)
        : typingFooter('rename', room)
    }

    case 'convert': {
      return footers().convert
    }
  }
}

type SetsPanelProps = {
  readonly band: Band
  readonly state: SetPickerState<SampleMode>
  readonly width: number
  readonly height: number
}

/**
The sample sets the selected track can play, opened with `.
*/
function SetsPanel({ band, state, width, height }: SetsPanelProps) {
  const { sound } = band.trackState
  const drums = sound.kind === 'drums'
  const how =
    state.mode === 'keys'
      ? 'a slice a key, from C3'
      : 'pitched from the nearest slice'
  const modeLine = drums ? undefined : (
    <Text dimColor>Plays {how} (Tab changes)</Text>
  )
  return (
    <SetPicker
      state={state}
      title={`Pick a sample set for ${band.trackLabel(band.track).toLowerCase()}`}
      inUse={sound.sampleSet}
      modeLine={modeLine}
      note={drums ? 'Its slices play on the pads.' : undefined}
      width={width}
      height={height}
      color={TRACK_COLOR[sound.kind]}
    />
  )
}

/**
How the sound plays, for the header: nothing while a player works, "off"
when asked for no sound, "no player" when none was found, "failed" when
the player gave up. Before the sound starts (and in tests) there is
nothing to say.
*/
export const soundState = (
  band: Pick<Band, 'output'>
): SoundState | undefined => band.output?.sound

/**
Room in the header for what play waits for: "starts in 3 beats".
*/
const HEADER_WAIT_ROOM = 'starts in 3 beats'.length

/**
The play screen's panel height in a window `height` rows tall: all but the
header, loop bar, lanes, gaps, message and footer.
*/
const playPanelHeight = (height: number): number => height - 10

/**
The selected track's notes, as the roll draws them.
*/
const selectedNotes = (band: Band): RollNote[] =>
  rollNotes(
    band.trackState.layers,
    DEFAULT_VELOCITY,
    new Set(band.notes.eventsOf(band.editor.pickedNotes))
  )

/**
Where the selected track's roll goes in a window this size.
*/
export const rollPlacement = (
  band: Band,
  setting: RollSetting,
  width: number,
  height: number
): RollPlacement => {
  if (band.editor.active) {
    // The notes being edited have the whole panel.
    return {
      kind: 'editing',
      height: playPanelHeight(height),
      tallKeys: false,
    }
  }

  const kind = band.trackState.sound.kind === 'drums' ? 'drums' : 'notes'
  return placeRoll({
    setting,
    width: width - 2,
    height: playPanelHeight(height),
    // Only asked for while the roll is on.
    wanted: (most) =>
      rollHeight(
        band.song.loopTicks > 0 ? selectedNotes(band) : [],
        kind,
        most,
        setting === 'beside'
          ? Math.min(most, TALL_KEYS_ROWS)
          : Math.min(most, EMPTY_ROLL_ROWS)
      ),
  })
}

type PlayPanelProps = {
  readonly band: Band
  readonly placement: RollPlacement
  readonly width: number
  readonly position: number
}

/**
The play screen's panel: the keys, with the selected track's piano roll
below or beside them when it's on and fits.
*/
function PlayPanel({ band, placement, width, position }: PlayPanelProps) {
  if (placement.kind === 'hidden') {
    return <Keyboard band={band} width={width} tall={placement.tallKeys} />
  }

  const { song, looper } = band
  const { kind } = band.trackState.sound
  const hasLoop = song.loopTicks > 0
  const notes = hasLoop ? selectedNotes(band) : []
  const rows: RollKind =
    kind === 'drums' ? { kind: 'drums' } : { kind: 'notes', key: song.key }
  const roll = (
    <PianoRoll
      notes={notes}
      rows={rows}
      loopTicks={song.loopTicks}
      position={hasLoop && looper.running ? position : undefined}
      recording={looper.recordingNow}
      quantize={song.quantize}
      held={band.heldNotes()}
      color={TRACK_COLOR[kind]}
      width={placement.kind === 'beside' ? placement.width : width}
      height={placement.height}
      hint={
        hasLoop
          ? `Nothing on ${band.trackLabel(band.track).toLowerCase()} yet`
          : looper.state === 'first'
            ? 'The notes show here once the loop closes'
            : 'Record a loop to see its notes here'
      }
    />
  )
  if (placement.kind === 'editing') {
    return roll
  }

  if (placement.kind === 'beside') {
    return (
      <Box>
        <Box width={placement.keysWidth} flexShrink={0}>
          <Keyboard
            band={band}
            width={placement.keysWidth}
            tall={placement.tallKeys}
          />
        </Box>
        <Box marginLeft={ROLL_GAP}>{roll}</Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Keyboard band={band} width={width} tall={placement.tallKeys} />
      <Text> </Text>
      {roll}
    </Box>
  )
}

const noSubscribe = () => () => {
  // Nothing changes without a converter.
}

const emptyConvert = { items: [], status: undefined, busy: false }
const noState = () => emptyConvert

type LoopBarProps = {
  readonly band: Band
  readonly position: number
  readonly width: number
  readonly frame: number
  readonly synced?: boolean
}

/**
Which scene plays, and which is next, for the loop bar: empty for a song
with one scene.
*/
export const sceneLabel = (
  song: Pick<Song, 'scene' | 'scenes'>,
  next: number | undefined
): string =>
  song.scenes.length < 2
    ? ''
    : `scene ${song.scene + 1}/${song.scenes.length}${next === undefined ? '' : ` → ${next + 1}`}`

/**
What the loop line says before there is a loop, longest first.
*/
export const loopHints = (
  looper: Pick<Looper, 'state' | 'recordedBars'>,
  frame: number,
  {
    scene,
    sceneIndex,
    synced,
  }: {
    /**
    The loop line's scene label: empty with one scene.
    */
    readonly scene: string
    readonly sceneIndex: number
    readonly synced?: boolean
  }
): string[] => {
  switch (looper.state) {
    case 'first': {
      const bar = looper.recordedBars(frame)
      return [
        `Recording the first loop: bar ${bar}. ${keyLabel('record')} closes it.`,
        `Recording the first loop: bar ${bar}.`,
      ]
    }

    case 'armed': {
      return synced
        ? [
            'Waiting for your first note. The loop starts on the bar it falls in.',
            'Waiting for your first note.',
          ]
        : [
            "Waiting for your first note. The loop starts there, or on the beat if you're close.",
            'Waiting for your first note. The loop starts there.',
            'Waiting for your first note.',
          ]
    }

    case 'stopped':
    case 'playing':
    case 'overdub': {
      const start =
        scene === ''
          ? 'No loop yet.'
          : `Scene ${sceneIndex + 1} has no loop yet.`
      return [
        `${start} Press ${keyLabel('record')} to record, or just play.`,
        `${start} ${keyLabel('record')} records.`,
        start,
      ]
    }
  }
}

function LoopBar({ band, position, width, frame, synced }: LoopBarProps) {
  const { looper, song } = band
  const scene = sceneLabel(song, looper.nextScene)
  if (!looper.hasLoop) {
    const text = fitText(
      loopHints(looper, frame, { scene, sceneIndex: song.scene, synced }),
      width
    )
    return (
      <Text
        wrap="truncate-end"
        color={looper.state === 'first' ? ink('red') : undefined}
        dimColor={looper.state === 'stopped'}
      >
        {text}
      </Text>
    )
  }

  const bars = song.loopTicks / 384
  const { bar, beat } = looper.beatAt(frame)
  // In the few milliseconds before play on its own time is heard, it's at
  // the top; waiting for the other apps' bar, it counts down the beats.
  const waiting = looper.waiting(frame)
  const sceneText = scene === '' ? '' : `  ${scene}`
  const wait = band.playWait(width - 6 - 8 - sceneText.length - 1, frame)
  const place = waiting
    ? ` bar 1.1 of ${bars}`
    : looper.running
      ? ` bar ${bar}.${beat} of ${bars}`
      : ` ${bars} bar${bars === 1 ? '' : 's'}`
  const where = wait === undefined ? place : ` ${wait}`
  const barWidth = Math.max(8, width - where.length - sceneText.length - 6)
  const head =
    !waiting && looper.running
      ? Math.min(barWidth - 1, Math.floor(position * barWidth))
      : -1
  return (
    <Text wrap="truncate-end">
      <Text dimColor>Loop </Text>
      <Text color={ink('green')}>{head >= 0 ? '━'.repeat(head) : ''}</Text>
      <Text bold>{head >= 0 ? '●' : ''}</Text>
      <Text dimColor>{'─'.repeat(barWidth - Math.max(0, head + 1))}</Text>
      <Text color={wait === undefined ? undefined : ink('yellow')}>
        {where}
      </Text>
      <Text>{sceneText}</Text>
    </Text>
  )
}
