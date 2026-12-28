/**
The flags tband takes, as meow reads them. The launcher reads the yes/no
ones from here too, so `--sync export` still finds the command.
*/
export const FLAGS = {
  song: { type: 'string', shortFlag: 's' },
  tempo: { type: 'number', shortFlag: 't' },
  key: { type: 'string', shortFlag: 'k' },
  scale: { type: 'string' },
  quantize: { type: 'string' },
  swing: { type: 'number' },
  view: { type: 'string' },
  samples: { type: 'string' },
  convert: { type: 'string', isMultiple: true },
  mic: { type: 'string' },
  output: { type: 'string' },
  stream: { type: 'string' },
  latency: { type: 'number' },
  micLatency: { type: 'number' },
  track: { type: 'string', default: 'lead' },
  out: { type: 'string' },
  bars: { type: 'number' },
  passes: { type: 'number' },
  scene: { type: 'number' },
  undo: { type: 'number' },
  sync: { type: 'boolean', default: false },
  midi: { type: 'string' },
  fx: { type: 'boolean', default: true },
  calibrate: { type: 'boolean', default: false },
} as const

/**
What the launch check needs. These commands print or write files and exit,
so they work in a pipe or a script. `--song export` names a song, but
`--sync export` exports.
*/
export const LAUNCH = {
  name: 'tband',
  plainCommands: ['export', 'convert', 'kits'],
  flags: FLAGS,
} as const
