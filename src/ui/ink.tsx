import {
  Box as InkBox,
  Text as InkText,
  type BoxProps,
  type TextProps,
} from 'ink'
import React from 'react'
import { noColor } from '../terminal.js'

const BOX_COLORS = [
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
] as const

/**
Ink's `Text`, without colors when `NO_COLOR` is set. Ink sends colors either
way, so colored text goes through this instead. Bold, dim and inverse stay.
*/
export function Text(props: TextProps) {
  if (!noColor) {
    return <InkText {...props} />
  }

  const { color, backgroundColor, ...rest } = props
  return <InkText {...rest} />
}

/**
Ink's `Box`, without border or background colors when `NO_COLOR` is set.
*/
export function Box(props: BoxProps & { readonly children?: React.ReactNode }) {
  if (!noColor) {
    return <InkBox {...props} />
  }

  const rest: Record<string, unknown> = { ...props }
  for (const name of BOX_COLORS) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete rest[name]
  }

  return <InkBox {...rest} />
}
