#!/usr/bin/env node
/**
 Retakes the readme's screenshots as SVG, with no dependencies beyond tmux
 (and ffmpeg for the animated GIFs).

 Each scene starts the built app in its own detached tmux session at a fixed
 size, presses its keys, waits, captures the screen with its colors, and
 draws it as an SVG terminal window. Sound goes to a player that throws it
 away, and each scene starts in a fresh temporary folder that also holds
 its settings, so nothing in your home folder is read or written.

 yarn build
 yarn screenshots                    every scene
 yarn screenshots some-scene x.gif   only these

 A scene, in SCENES below:

 name    the file it makes in OUTPUT: name.svg, or name itself for a
         name.gif, which is filmed frame by frame
 size    [columns, rows] of the window
 args    the app's options
 keys    what to press, below
 wait    ms to wait after the last key before the capture (default 300)
 start   ms to wait for the app to settle before the first key (default 700)
 kitty   send keys as the kitty keyboard protocol does (see below)
 files   files to write in the scene's folder first, by path: the app
         starts there, and keeps its settings in config/<app>
 sound   false to leave out --stream, for an option that must come alone
 trim    cut the blank rows and columns from the edges
 title   the window's title (default: the app's name)

 Keys, as a scene lists them:

 'a', 'Enter', 'S-a'   press and let go (S- holds Shift, C- Ctrl, M- Alt)
 '+a', '-a'            press and hold, then let go later
 250                   wait 250 ms before the next key
 'frame' or 'frame:N'  a frame of the GIF, shown for N ms (default 150)

 Named keys: Enter, Tab, Space, Backspace, Escape, Delete, Up, Down, Left,
 Right, PageUp, PageDown. With `kitty: true` keys are sent as the kitty
 keyboard protocol sends them, releases included, as in kitty or Ghostty,
 and the app is told the terminal reports releases. Without it they're sent
 as a plain terminal sends them, and holding a key isn't possible.
 */
/* eslint-disable no-await-in-loop -- Keys go to the app one at a time, in order. */
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// What to take. Change the scenes here.

const APP = 'tband'
const OUTPUT = 'media'

// A song to play over: two bars of drums, bass and chords in C minor, with
// the lead track left for the keyboard. 96 ticks to the beat.
const played = (tick, length, velocity, sound) => ({
  tick,
  length,
  velocity,
  ...(typeof sound === 'string' ? { pad: sound } : { notes: sound }),
  cycle: -1,
})
const NIGHT_DRIVE = {
  app: 'tband',
  version: 1,
  name: 'Night Drive',
  tempo: 96,
  key: { root: 0, mode: 'minor' },
  scale: 'pentatonic',
  loopTicks: 768,
  quantize: '1/16',
  metronome: true,
  tracks: [
    [
      ...[0, 144, 384, 528].map((tick) => played(tick, 0, 0.9, 'kick')),
      ...[192, 576].map((tick) => played(tick, 0, 0.85, 'snare')),
      ...[0, 48, 96, 144, 192, 240, 288, 384, 432, 480, 528, 576, 624, 672].map(
        (tick) => played(tick, 0, tick % 96 ? 0.6 : 0.75, 'closedHat')
      ),
      ...[336, 720].map((tick) => played(tick, 0, 0.7, 'openHat')),
    ],
    [
      played(0, 168, 0.85, [36]),
      played(192, 72, 0.7, [36]),
      played(288, 72, 0.75, [43]),
      played(384, 168, 0.85, [39]),
      played(576, 72, 0.7, [41]),
      played(672, 72, 0.75, [43]),
    ],
    [
      played(0, 360, 0.7, [48, 51, 55, 58]),
      played(384, 180, 0.7, [51, 55, 58]),
      played(576, 180, 0.7, [53, 56, 60]),
    ],
    [],
  ].map((events) => ({ layers: events.length > 0 ? [{ events }] : [] })),
}
const SONG_FILES = { 'config/tband/songs/night-drive.json': NIGHT_DRIVE }
const SONG = ['--song', 'night-drive']

// A hummed melody to convert: eight sung notes up and down C minor
// pentatonic, as a 16-bit mono WAV.
const humWav = () => {
  const rate = 22_050
  const notes = [60, 63, 65, 67, 70, 67, 65, 63]
  const noteLength = Math.round(rate * 0.3)
  const samples = notes.length * noteLength + rate / 2
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  let phase = 0
  for (let index = 0; index < samples; index++) {
    const note = notes[Math.floor(index / noteLength)]
    const within = (index % noteLength) / noteLength
    // A soft start and end to each note, and silence after the last.
    const level =
      note === undefined ? 0 : Math.min(1, within * 12, (1 - within) * 12)
    phase += (2 * Math.PI * 440 * 2 ** (((note ?? 60) - 69) / 12)) / rate
    const value = level * 0.5 * (Math.sin(phase) + 0.3 * Math.sin(2 * phase))
    wav.writeInt16LE(Math.round(value * 20_000), 44 + index * 2)
  }

  return wav
}

// Frames for a GIF while the loop plays: `count` frames, `ms` apart.
const film = (count, ms) =>
  Array.from({ length: count }, () => [`frame:${ms}`, ms]).flat()

// Lead notes for the GIF: hold each key for a frame or two.
const lead = (keys) =>
  keys.flatMap((key) => [
    `+${key}`,
    'frame:160',
    160,
    'frame:160',
    160,
    `-${key}`,
    'frame:160',
    160,
  ])

const SCENES = [
  {
    name: 'tband-loop.gif',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: [
      'Space',
      ...film(6, 160),
      'Tab',
      'Tab',
      'Tab',
      ...film(3, 160),
      ...lead(['d', 'f', 'g', 'f', 'd', 's', 'a', 'f', 'g', 'h', 'g', 'd']),
      ...film(6, 160),
    ],
  },
  {
    name: 'tband-play-lead',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'Tab', 'Tab', 'Tab', 900, '+d', '+g'],
    wait: 200,
  },
  {
    name: 'tband-play-chords',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'Tab', 'Tab', 900, '+f'],
    wait: 200,
  },
  {
    name: 'tband-play-drums',
    size: [80, 24],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 1100, '+z', '+c'],
    wait: 30,
  },
  {
    // The chords track's loop on the piano roll, under the keys.
    name: 'tband-roll',
    size: [80, 30],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'Tab', 'Tab', '`', 1300],
    wait: 0,
  },
  {
    name: 'tband-sound',
    size: [80, 26],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'Tab', 'o', 900],
    wait: 0,
  },
  {
    name: 'tband-song',
    size: [80, 26],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'k', 900],
    wait: 0,
  },
  {
    name: 'tband-convert',
    size: [80, 22],
    kitty: true,
    files: { ...SONG_FILES, 'hum.wav': humWav() },
    args: [...SONG, '--convert', 'hum.wav', '--view', 'convert'],
    keys: ['Space', 'Tab', 'Tab', 'Tab', 'Right', 400, 'Enter', 1500],
    wait: 0,
  },
  {
    name: 'tband-narrow',
    size: [64, 20],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['Space', 'Tab', 900, '+f'],
    wait: 150,
  },
  {
    name: 'tband-help',
    size: [80, 28],
    kitty: true,
    files: SONG_FILES,
    args: SONG,
    keys: ['a', 'S-/'],
    wait: 300,
  },
]

// The colors of the terminal: a dark theme, as in the earlier screenshots.
const THEME = {
  background: '#1e1e2e',
  foreground: '#cdd6f4',
  title: '#6c7086',
  ansi: [
    '#11111b',
    '#f38ba8',
    '#a6e3a1',
    '#f9e2af',
    '#89b4fa',
    '#cba6f7',
    '#74c7ec',
    '#dcdce4',
    '#6c7086',
    '#f38ba8',
    '#a6e3a1',
    '#f9e2af',
    '#89b4fa',
    '#f5c2e7',
    '#89dceb',
    '#f0f0f6',
  ],
}

const FONT =
  "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace"
const FONT_SIZE = 15
const CELL_WIDTH = 9
const CELL_HEIGHT = 19
const PADDING = 18
const TITLE_BAR = 30

// How it's done.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputDirectory = path.join(root, OUTPUT)
const bin = path.join(root, 'dist', 'bin.js')
const socket = 'shots'
const gap = 60

const tmux = (...arguments_) =>
  execFileSync('tmux', ['-L', socket, '-f', '/dev/null', ...arguments_], {
    encoding: 'utf8',
  })

// Keys as the kitty keyboard protocol sends them: CSI code ; modifiers : event u
const KITTY_CODES = {
  Enter: 13,
  Tab: 9,
  Space: 32,
  Backspace: 127,
  Escape: 27,
}
const KITTY_FUNCTIONAL = {
  Up: '1A',
  Down: '1B',
  Right: '1C',
  Left: '1D',
  Delete: '3~',
  PageUp: '5~',
  PageDown: '6~',
}
const TMUX_NAMES = {
  Enter: 'Enter',
  Tab: 'Tab',
  Space: 'Space',
  Backspace: 'BSpace',
  Escape: 'Escape',
  Delete: 'DC',
  Up: 'Up',
  Down: 'Down',
  Left: 'Left',
  Right: 'Right',
  PageUp: 'PPage',
  PageDown: 'NPage',
}

const parseKey = (token) => {
  const modifiers = { shift: false, alt: false, ctrl: false }
  let name = token
  while (/^[CMS]-./v.test(name)) {
    modifiers[{ S: 'shift', M: 'alt', C: 'ctrl' }[name[0]]] = true
    name = name.slice(2)
  }

  return { name, ...modifiers }
}

const kittySequence = ({ name, shift, alt, ctrl }, event) => {
  const modifiers = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0)
  const functional = KITTY_FUNCTIONAL[name]
  if (functional) {
    const [number, final] = [functional.slice(0, -1), functional.at(-1)]
    return `\u{1B}[${number};${modifiers}:${event}${final}`
  }

  const code = KITTY_CODES[name] ?? name.toLowerCase().codePointAt(0)
  return `\u{1B}[${code};${modifiers}:${event}u`
}

const sendRaw = (session, text) => {
  const hex = [...Buffer.from(text, 'utf8')].map((byte) =>
    byte.toString(16).padStart(2, '0')
  )
  tmux('send-keys', '-t', session, '-H', ...hex)
}

const sendKey = (session, scene, token) => {
  const held = token.startsWith('+') && token.length > 1
  const release = token.startsWith('-') && token.length > 1
  const key = parseKey(held || release ? token.slice(1) : token)
  if (scene.kitty) {
    if (!release) {
      sendRaw(session, kittySequence(key, 1))
    }

    if (!held) {
      sendRaw(session, kittySequence(key, 3))
    }

    return
  }

  if (release) {
    return
  }

  const prefix = (key.ctrl ? 'C-' : '') + (key.alt ? 'M-' : '')
  const name = TMUX_NAMES[key.name]
  if (name) {
    tmux('send-keys', '-t', session, `${prefix}${key.shift ? 'S-' : ''}${name}`)
  } else {
    const character = key.shift ? key.name.toUpperCase() : key.name
    tmux(
      'send-keys',
      '-t',
      session,
      ...(prefix ? [`${prefix}${character}`] : ['-l', character])
    )
  }
}

const capture = (session) =>
  tmux('capture-pane', '-t', session, '-p', '-e', '-N').replace(/\n$/v, '')

const isBlank = (session) =>
  tmux('capture-pane', '-t', session, '-p').trim() === ''

// Reading the captured screen.

const defaultStyle = () => ({
  fg: undefined,
  bg: undefined,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
})

const color256 = (index) => {
  if (index < 16) {
    return THEME.ansi[index]
  }

  if (index < 232) {
    const steps = [0, 95, 135, 175, 215, 255]
    const value = index - 16
    return rgb(
      steps[Math.floor(value / 36)],
      steps[Math.floor(value / 6) % 6],
      steps[value % 6]
    )
  }

  const level = 8 + (index - 232) * 10
  return rgb(level, level, level)
}

const rgb = (red, green, blue) =>
  `#${[red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('')}`

const SGR_FLAGS = {
  1: ['bold', true],
  2: ['dim', true],
  3: ['italic', true],
  4: ['underline', true],
  7: ['inverse', true],
  23: ['italic', false],
  24: ['underline', false],
  27: ['inverse', false],
}

// The color a plain color code sets, as [fg or bg, color].
const sgrColor = (code) => {
  if (code >= 30 && code <= 37) {
    return ['fg', THEME.ansi[code - 30]]
  }

  if (code >= 90 && code <= 97) {
    return ['fg', THEME.ansi[code - 90 + 8]]
  }

  if (code >= 40 && code <= 47) {
    return ['bg', THEME.ansi[code - 40]]
  }

  if (code >= 100 && code <= 107) {
    return ['bg', THEME.ansi[code - 100 + 8]]
  }

  if (code === 39 || code === 49) {
    return [code === 39 ? 'fg' : 'bg', undefined]
  }

  return undefined
}

const applySgr = (style, parameters) => {
  const codes = parameters === '' ? [0] : parameters.split(/[:;]/v).map(Number)
  let index = 0
  while (index < codes.length) {
    const code = codes[index]
    index++
    const color = sgrColor(code)
    if (code === 0) {
      Object.assign(style, defaultStyle())
    } else if (code === 22) {
      style.bold = false
      style.dim = false
    } else if (Object.hasOwn(SGR_FLAGS, code)) {
      const [name, value] = SGR_FLAGS[code]
      style[name] = value
    } else if (color) {
      style[color[0]] = color[1]
    } else if (code === 38 || code === 48) {
      // 38;5;n for one of 256 colors, 38;2;r;g;b for any color.
      const key = code === 38 ? 'fg' : 'bg'
      if (codes[index] === 5) {
        style[key] = color256(codes[index + 1])
        index += 2
      } else if (codes[index] === 2) {
        style[key] = rgb(codes[index + 1], codes[index + 2], codes[index + 3])
        index += 4
      }
    }
  }
}

const isWide = (code) =>
  (code >= 0x11_00 && code <= 0x11_5f) ||
  (code >= 0x2e_80 && code <= 0xa4_cf) ||
  (code >= 0xac_00 && code <= 0xd7_a3) ||
  (code >= 0xf9_00 && code <= 0xfa_ff) ||
  (code >= 0xfe_30 && code <= 0xfe_4f) ||
  (code >= 0xff_00 && code <= 0xff_60) ||
  (code >= 0x1_f3_00 && code <= 0x1_fa_ff)

// The screen as rows of cells, each a character and its style.
const parseScreen = (text, [columns, rows]) => {
  const lines = text.split('\n').slice(0, rows)
  return Array.from({ length: rows }, (_, row) => {
    const cells = []
    const style = defaultStyle()
    const line = lines[row] ?? ''
    for (let index = 0; index < line.length;) {
      if (line[index] === '\u{1B}') {
        // An escape sequence: ESC [ parameters, then one letter. Only colors
        // and styles (m) matter.
        let end = index + 2
        while (end < line.length && '0123456789;:'.includes(line[end])) {
          end++
        }

        if (line[index + 1] === '[' && line[end] === 'm') {
          applySgr(style, line.slice(index + 2, end))
        }

        index = (line[index + 1] === '[' ? end : index) + 1
        continue
      }

      const character = String.fromCodePoint(line.codePointAt(index))
      index += character.length
      cells.push({ character, style: { ...style } })
      if (isWide(character.codePointAt(0))) {
        cells.push({ character: '', style: { ...style } })
      }
    }

    while (cells.length < columns) {
      cells.push({ character: ' ', style: defaultStyle() })
    }

    return cells.slice(0, columns)
  })
}

// Drawing it.

const mix = (color, other, amount) => {
  const parse = (hex) =>
    [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const [a, b] = [parse(color), parse(other)]
  return rgb(
    ...a.map((value, index) => Math.round(value + (b[index] - value) * amount))
  )
}

const colors = (style) => {
  let fg = style.fg ?? THEME.foreground
  let { bg } = style
  if (style.inverse) {
    ;[fg, bg] = [bg ?? THEME.background, fg]
  }

  if (style.dim) {
    fg = mix(fg, bg ?? THEME.background, 0.45)
  }

  return { fg, bg }
}

const escapeXml = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Box-drawing lines are drawn as lines rather than letters, so they join up
// between rows whatever font the viewer has: which arms each one has (up,
// right, down, left) and whether it's heavy.
const BOX = {
  '─': ['0101'],
  '━': ['0101', true],
  '│': ['1010'],
  '┃': ['1010', true],
  '┌': ['0110'],
  '┐': ['0011'],
  '└': ['1100'],
  '┘': ['1001'],
  '╭': ['0110'],
  '╮': ['0011'],
  '╰': ['1100'],
  '╯': ['1001'],
  '├': ['1110'],
  '┤': ['1011'],
  '┬': ['0111'],
  '┴': ['1101'],
  '┼': ['1111'],
}

// Blocks as [left, top, width, height, opacity], in cells. Full blocks leave
// a sliver above and below, as most terminals' line spacing does, so bars on
// rows next to each other stay apart.
const BLOCKS = {
  '█': [0, 0.06, 1, 0.88, 1],
  '▀': [0, 0, 1, 0.5, 1],
  '▄': [0, 0.5, 1, 0.5, 1],
  '▌': [0, 0.06, 0.5, 0.88, 1],
  '▐': [0.5, 0.06, 0.5, 0.88, 1],
  '░': [0, 0.06, 1, 0.88, 0.25],
  '▒': [0, 0.06, 1, 0.88, 0.45],
  '▓': [0, 0.06, 1, 0.88, 0.65],
}

const round = (value) => Math.round(value * 100) / 100

// The screen without its blank rows at the top and bottom, and its blank
// columns on the right.
const trimScreen = (screen) => {
  const isEmpty = ({ character, style }) => character.trim() === '' && !style.bg
  const used = (cells) => cells.findLastIndex((cell) => !isEmpty(cell)) + 1
  const first = screen.findIndex((cells) => used(cells) > 0)
  const last = screen.findLastIndex((cells) => used(cells) > 0)
  if (first === -1) {
    return screen
  }

  const rows = screen.slice(first, last + 1)
  const columns = Math.max(...rows.map((cells) => used(cells)))
  return rows.map((cells) => cells.slice(0, columns))
}

const renderSvg = (screen, title, { corners = 10 } = {}) => {
  const columns = screen[0].length
  const width = columns * CELL_WIDTH + PADDING * 2
  const height = screen.length * CELL_HEIGHT + PADDING * 2 + TITLE_BAR
  const top = TITLE_BAR + PADDING
  const rects = []
  const shapes = []
  const texts = []

  for (const [row, cells] of screen.entries()) {
    const y = top + row * CELL_HEIGHT
    const spans = []
    for (const [column, { character, style }] of cells.entries()) {
      const { fg, bg } = colors(style)
      const x = PADDING + column * CELL_WIDTH
      if (bg) {
        const last = rects.at(-1)
        if (
          last &&
          last.y === y &&
          last.bg === bg &&
          last.x + last.width === x
        ) {
          last.width += CELL_WIDTH
        } else {
          rects.push({ x, y, width: CELL_WIDTH, bg })
        }
      }

      if (character === ' ' || character === '') {
        continue
      }

      const box = BOX[character]
      if (box) {
        const [arms, heavy] = box
        const [cx, cy] = [x + CELL_WIDTH / 2, y + CELL_HEIGHT / 2]
        const ends = [
          [cx, y],
          [x + CELL_WIDTH, cy],
          [cx, y + CELL_HEIGHT],
          [x, cy],
        ]
        const lines = [...arms]
          .map((arm, index) =>
            arm === '1'
              ? `M${round(cx)} ${round(cy)}L${ends[index].map((value) => round(value)).join(' ')}`
              : ''
          )
          .join('')
        shapes.push(
          `<path d="${lines}" stroke="${fg}" stroke-width="${heavy ? 2.4 : 1.1}" stroke-linecap="square"/>`
        )
        continue
      }

      const block = BLOCKS[character]
      if (block) {
        const [left, up, across, down, opacity] = block
        shapes.push(
          `<rect x="${round(x + left * CELL_WIDTH)}" y="${round(y + up * CELL_HEIGHT)}" width="${round(across * CELL_WIDTH)}" height="${round(down * CELL_HEIGHT)}" fill="${fg}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''}/>`
        )
        continue
      }

      // One span per word, each placed on its own column, so the text keeps
      // to the grid in any monospace font.
      const key = [fg, style.bold, style.italic, style.underline].join(',')
      const last = spans.at(-1)
      if (last && last.key === key && last.end === column) {
        last.text += character
        last.end = column + 1
      } else {
        spans.push({ key, fg, style, text: character, x, end: column + 1 })
      }
    }

    if (spans.length === 0) {
      continue
    }

    const baseline = round(y + CELL_HEIGHT * 0.74)
    const tspans = spans.map(({ fg, style, text, x }) => {
      const attributes = [`x="${x}"`, `fill="${fg}"`]
      if (style.bold) {
        attributes.push('font-weight="bold"')
      }

      if (style.italic) {
        attributes.push('font-style="italic"')
      }

      if (style.underline) {
        attributes.push('text-decoration="underline"')
      }

      return `<tspan ${attributes.join(' ')}>${escapeXml(text)}</tspan>`
    })
    texts.push(`<text y="${baseline}">${tspans.join('')}</text>`)
  }

  const dots = ['#f38ba8', '#f9e2af', '#a6e3a1']
    .map(
      (fill, index) =>
        `<circle cx="${PADDING + 6 + index * 20}" cy="${TITLE_BAR / 2 + 4}" r="6" fill="${fill}"/>`
    )
    .join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `<rect width="${width}" height="${height}" rx="${corners}" fill="${THEME.background}"/>`,
    dots,
    `<text x="${width / 2}" y="${TITLE_BAR / 2 + 9}" text-anchor="middle" font-family="${FONT}" font-size="13" fill="${THEME.title}">${escapeXml(title)}</text>`,
    // Square edges, so rows of the same color meet without a seam.
    '<g shape-rendering="crispEdges">',
    ...rects.map(
      ({ x, y, width: across, bg }) =>
        `<rect x="${x}" y="${y}" width="${across}" height="${CELL_HEIGHT}" fill="${bg}"/>`
    ),
    '</g>',
    `<g fill="none">${shapes.join('')}</g>`,
    `<g font-family="${FONT}" font-size="${FONT_SIZE}" xml:space="preserve">`,
    ...texts,
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

// Taking a scene.

const takeScene = async (scene, folder) => {
  // A dot in a session's name reads to tmux as a pane.
  const session = `${APP}-${scene.name}`.replaceAll('.', '-')
  // A folder of its own, which the app starts in and keeps its settings in
  // (under config): an app still saving as the last scene's session closes
  // can't reach it.
  const home = path.join(folder, session)
  const configHome = path.join(home, 'config')
  fs.mkdirSync(path.join(configHome, APP), { recursive: true })
  for (const [name, content] of Object.entries(scene.files ?? {})) {
    const file = path.join(home, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      typeof content === 'string' || content instanceof Uint8Array
        ? content
        : `${JSON.stringify(content, undefined, 2)}\n`
    )
  }

  const [columns, rows] = scene.size
  const command = [
    'env',
    `XDG_CONFIG_HOME=${configHome}`,
    'TERM=xterm-256color',
    process.execPath,
    bin,
    ...(scene.sound === false ? [] : ['--stream', path.join(folder, 'sox')]),
    ...scene.args,
  ]
  // No echo, so the answer to the app's kitty query can't land on the screen,
  // and the pane stays open after a command such as --help has finished.
  tmux(
    'new-session',
    '-d',
    '-s',
    session,
    '-x',
    String(columns),
    '-y',
    String(rows),
    '-c',
    home,
    'sh',
    '-c',
    'stty -echo; "$@"; exec sleep 3600',
    'sh',
    ...command
  )
  try {
    tmux('set-option', '-t', session, 'status', 'off')
    tmux(
      'resize-window',
      '-t',
      session,
      '-x',
      String(columns),
      '-y',
      String(rows)
    )
    if (scene.kitty) {
      // Answer the app's question about key releases as kitty does, until it
      // has drawn its first screen.
      const reply = '\u{1B}[?11u'
      for (let tries = 0; tries < 200 && isBlank(session); tries++) {
        sendRaw(session, reply)
        await sleep(25)
      }

      for (let tries = 0; tries < 6; tries++) {
        sendRaw(session, reply)
        await sleep(25)
      }
    } else {
      for (let tries = 0; tries < 200 && isBlank(session); tries++) {
        await sleep(25)
      }
    }

    await sleep(scene.start ?? 700)
    const frames = []
    for (const token of scene.keys) {
      if (typeof token === 'number') {
        await sleep(token)
      } else if (token.startsWith('frame')) {
        frames.push({
          screen: capture(session),
          hold: Number(token.split(':', 2)[1] ?? 150),
        })
      } else {
        sendKey(session, scene, token)
        await sleep(gap)
      }
    }

    await sleep(scene.wait ?? 300)
    const text = capture(session).replaceAll(configHome, '~/.config')
    return {
      screen: parseScreen(text, scene.size),
      frames: frames.map(({ screen, hold }) => ({
        screen: parseScreen(
          screen.replaceAll(configHome, '~/.config'),
          scene.size
        ),
        hold,
      })),
    }
  } finally {
    tmux('kill-session', '-t', session)
  }
}

const writeGif = (name, frames, folder) => {
  const framesFolder = path.join(folder, `${name}-frames`)
  fs.mkdirSync(framesFolder, { recursive: true })
  const list = []
  for (const [index, { svg, hold }] of frames.entries()) {
    const svgFile = path.join(
      framesFolder,
      `${String(index).padStart(4, '0')}.svg`
    )
    const pngFile = svgFile.replace(/\.svg$/v, '.png')
    fs.writeFileSync(svgFile, svg)
    // Drawn at one and a half times the size, so the GIF stays sharp.
    const { width } = /width="(?<width>\d+)"/v.exec(svg).groups
    const scaled = String(Math.round(Number(width) * 1.5))
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-width',
      scaled,
      '-i',
      svgFile,
      pngFile,
    ])
    list.push(`file '${pngFile}'`, `duration ${hold / 1000}`)
  }

  // The last frame is listed twice, as ffmpeg's concat format wants.
  list.push(list.at(-2))
  const listFile = path.join(framesFolder, 'frames.txt')
  fs.writeFileSync(listFile, `${list.join('\n')}\n`)
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-filter_complex',
    'split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    path.join(outputDirectory, name),
  ])
}

const wanted = process.argv.slice(2)
const unknown = wanted.filter((name) =>
  SCENES.every((scene) => scene.name !== name)
)
if (unknown.length > 0) {
  console.error(`No scene called ${unknown.join(', ')}.`)
  process.exitCode = 1
} else if (fs.existsSync(bin)) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `${APP}-screenshots-`))
  // A player that throws the sound away. It's called sox, so the header
  // reads as it would with SoX.
  fs.writeFileSync(
    path.join(folder, 'sox'),
    '#!/bin/sh\nexec cat >/dev/null\n',
    {
      mode: 0o755,
    }
  )
  fs.mkdirSync(outputDirectory, { recursive: true })
  try {
    for (const scene of SCENES) {
      if (wanted.length > 0 && !wanted.includes(scene.name)) {
        continue
      }

      const { screen, frames } = await takeScene(scene, folder)
      const title = scene.title ?? APP
      // A scene named *.gif is filmed frame by frame; any other is one SVG.
      const file = scene.name.endsWith('.gif')
        ? scene.name
        : `${scene.name}.svg`
      if (file.endsWith('.gif')) {
        writeGif(
          file,
          // Square corners: a GIF can't fade them into the page.
          frames.map((frame) => ({
            svg: renderSvg(frame.screen, title, { corners: 0 }),
            hold: frame.hold,
          })),
          folder
        )
      } else {
        fs.writeFileSync(
          path.join(outputDirectory, file),
          renderSvg(scene.trim ? trimScreen(screen) : screen, title)
        )
      }

      console.log(`${OUTPUT}/${file}`)
    }
  } finally {
    // Apps that save as they quit may still be writing: try a few times.
    fs.rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    })
  }
} else {
  console.error('Build the app first: yarn build')
  process.exitCode = 1
}
