/**
The screens, in the order Tab walks them. Kept apart from the controls,
so the commands can check --view without loading Ink.
*/
export type View = 'play' | 'sound' | 'song' | 'convert' | 'layers' | 'scenes'

export const VIEWS: readonly View[] = [
  'play',
  'sound',
  'song',
  'convert',
  'layers',
  'scenes',
]
