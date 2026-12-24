/**
 * Where every card in a grid is, worked out rather than measured.
 *
 * All cards are one size, so the position of any of them is arithmetic, and
 * only the ones near the viewport have to exist. See `trackLayout` for the same
 * idea applied to the list.
 */
import type { Span } from './trackLayout'


export interface GridMetrics {

  /** Width there is to fill. */
  readonly width: number

  /** The narrowest a card may be; the leftover is shared out between them. */
  readonly minCardWidth: number

  /** What a card has below its square cover. */
  readonly captionHeight: number
  readonly gap:           number
}

export interface GridLayout {
  readonly columns:    number
  readonly cardWidth:  number
  readonly cardHeight: number

  /** Height of all `count` cards together. */
  readonly height:   number
  readonly position: (index: number) => { readonly x: number; readonly y: number }

  /** Cards touching the vertical window `[from, to)`. */
  readonly cardsIn: (from: number, to: number) => Span
}

export function layoutGrid (count: number, { width, minCardWidth, captionHeight, gap }: GridMetrics): GridLayout {
  const columns    = Math.max(1, Math.floor((width + gap) / (minCardWidth + gap)))
  const cardWidth  = width > 0 ? (width - gap * (columns - 1)) / columns : minCardWidth
  const cardHeight = cardWidth + captionHeight
  const stride     = cardHeight + gap
  const rows       = Math.ceil(count / columns)
  const clamp      = (row: number) =>
    Math.max(0, Math.min(rows, row)) * columns

  return {
    columns,
    cardWidth,
    cardHeight,
    height:   Math.max(0, rows * stride - gap),
    position: index =>
      ({ x: index % columns * (cardWidth + gap), y: Math.floor(index / columns) * stride }),
    cardsIn: (from, to) =>
      ({
        start: clamp(Math.floor((from + gap) / stride)),
        end:   Math.min(count, clamp(Math.ceil(to / stride))),
      }),
  }
}
