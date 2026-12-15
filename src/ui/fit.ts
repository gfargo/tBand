/**
How many cells `text` takes: one a character (tBand's own text has no wide
characters).
*/
export const cells = (text: string): number => [...text].length

/**
The longest of `choices` that fits in `room` cells, or the last.
*/
export const fitText = (choices: readonly string[], room: number): string =>
  choices.find((text) => cells(text) <= room) ?? choices.at(-1)!
