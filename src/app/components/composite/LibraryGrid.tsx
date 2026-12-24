/**
 * Card browsing for the library.
 *
 * What a card *is* follows the grouping: ungrouped there is one per track,
 * which plays when it is opened, and every other mode has one per bucket, which
 * opens as a list. Only the cards near the viewport exist, so a grid of six
 * thousand asks for a few dozen covers.
 */
/* eslint-disable react-strict/no-style-prop -- Where a card is, and how wide, is
   runtime geometry; CSS still owns what it looks like. */
import { useMemo, useRef } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useSettings, useUI } from '../../contexts'
import type { GridDensity, Grouping, GroupScope, Track } from '../../contexts'
import { useElementWidth } from '../../hooks/useElementWidth'
import { useScrollAnchor } from '../../hooks/useScrollAnchor'
import { useScrollWindow } from '../../hooks/useScrollWindow'
import { TITLE_ORDER, useSortableTable } from '../../hooks/useSortableTable'
import { setDragPayload } from '../../utils/dnd'
import type { DragPayload } from '../../utils/dnd'
import { afterPointerRelease } from '../../utils/events'
import { layoutGrid } from '../../utils/gridLayout'
import type { GridLayout } from '../../utils/gridLayout'
import { buildGroups } from '../../utils/grouping'
import { basename } from '../../utils/paths'
import type { PopoverPoint } from '../atomic/Popover'
import { MediaCard } from './MediaCard'


const MIN_CARD_WIDTH: Readonly<Record<GridDensity, number>> = { 'grid-sm': 128, 'grid-lg': 200 }

/** The two lines under a cover and the card's padding, at the normal type size. */
const CAPTION_HEIGHT = 52

const GAP = 8

interface LibraryGridProps {
  readonly tracks: readonly Track[]

  /** What the grid is narrowed to. A new search is read from the top. */
  readonly query?:   string
  readonly grouping: Grouping
  readonly density:  GridDensity

  /** Drill into a bucket. Never called when `grouping` is `none`. */
  readonly onOpen: (scope: GroupScope) => void
  readonly onPlay: (tracks: readonly Track[], startIndex: number) => void

  /** Right-click on a card, with the track or every track it stands for. */
  readonly onContextMenu?: (tracks: readonly Track[], point: PopoverPoint) => void
}

/** What one tile shows and does, whichever kind it is. */
interface Card {
  readonly key:      string
  readonly title:    string
  readonly subtitle: string

  /** What it stands for: one track, or a bucket of them. */
  readonly tracks: readonly Track[]
  readonly drag:   DragPayload
  readonly scope:  GroupScope | null
}

interface GridCardProps extends Pick<LibraryGridProps, 'onPlay' | 'onContextMenu'> {
  readonly card:   Card
  readonly index:  number
  readonly count:  number
  readonly layout: GridLayout
  readonly onOpen: () => void
}

const trackCard = (track: Track): Card =>
  ({
    key:      track.id,
    title:    track.title,
    subtitle: track.artist,
    tracks:   [ track ],
    drag:     { kind: 'tracks', trackIds: [ track.id ], label: track.title },
    scope:    null,
  })

const bucketCards = (tracks: readonly Track[], grouping: Exclude<Grouping, 'none'>, sorted: boolean): readonly Card[] =>
  buildGroups(tracks, grouping, sorted).map(({ key, label, subtitle, tracks: members }) =>
    ({
      key,
      subtitle,
      title:  grouping === 'path' ? basename(label) : label,
      tracks: members,
      drag:   { kind: 'group', grouping, key, label },
      scope:  { grouping, key, label },
    }))

/** How far each arrow key moves, in cards. */
const steps = (columns: number): Readonly<Record<string, number>> =>
  ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns })

function GridCard ({ card, index, count, layout, onOpen, onPlay, onContextMenu }: GridCardProps) {
  const { title, subtitle, tracks, drag, scope } = card
  const { x, y }                                 = layout.position(index)
  const [ cover ]                                = tracks

  const openMenu = (event: MouseEvent) => {
    event.preventDefault()

    const point = { x: event.clientX, y: event.clientY }
    afterPointerRelease(event.buttons, () =>
      onContextMenu?.(tracks, point))
  }

  return <li
    style={{ width: layout.cardWidth, height: layout.cardHeight, transform: `translate(${x}px, ${y}px)` }}
    data-index={ index }
    aria-posinset={ index + 1 }
    aria-setsize={ count }>
    <MediaCard
      title={ title }
      subtitle={ subtitle }
      artId={ cover?.artId }
      color={ cover?.coverColor }
      onOpen={ onOpen }
      onPlay={ scope
        ? () =>
          onPlay(tracks, 0)
        : undefined }
      onDragStart={ event =>
        setDragPayload(event.dataTransfer, drag) }
      onContextMenu={ openMenu } />
  </li>
}

export function LibraryGrid ({ tracks, query, grouping, density, onOpen, onPlay, onContextMenu }: LibraryGridProps) {
  const scrollRef         = useRef<HTMLDivElement>(null)
  const listRef           = useRef<HTMLUListElement>(null)
  const { sort, setSort } = useUI()
  const { fontScale }     = useSettings()
  const { sorted, order } = useSortableTable(tracks, {
    sort, setSort, naturalOrder: null, fallback: grouping === 'none' ? TITLE_ORDER : null,
  })

  const cards = useMemo(() =>
    grouping === 'none' ? sorted.map(trackCard) : bucketCards(sorted, grouping, order !== null), [ sorted, grouping, order ])

  const width  = useElementWidth(scrollRef)
  const layout = useMemo(() =>
    layoutGrid(cards.length, {
      width,
      minCardWidth:  MIN_CARD_WIDTH[density],
      captionHeight: CAPTION_HEIGHT * fontScale,
      gap:           GAP,
    }), [ cards.length, width, density, fontScale ])

  const { from, to, offset } = useScrollWindow(scrollRef, listRef)
  useScrollAnchor(scrollRef, listRef, offset, {
    layout,
    contents: JSON.stringify([ query, sort, grouping ]),
    at:       top =>
      [ cards[layout.cardsIn(top, top + 1).start]?.key ?? '' ],
    offsetOf: key => {
      const index = cards.findIndex(card =>
        card.key === key)
      return index < 0 ? undefined : layout.position(index).y
    },
  })

  const { start, end } = layout.cardsIn(from, to)

  /** Arrow keys move between cards the way they are laid out. */
  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const step  = steps(layout.columns)[event.key]
    const index = Number((event.target as HTMLElement).closest('li')?.dataset.index)
    const next  = index + (step ?? NaN)
    if (!(next >= 0 && next < cards.length))
      return

    event.preventDefault()
    listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"] .card-open`)?.focus()
  }

  return <div ref={ scrollRef } className='library-grid-scroll'>
    <ul ref={ listRef } className='library-grid' style={{ height: layout.height }} onKeyDown={ handleKeyDown }>
      {cards.slice(start, end).map((card, i) =>
        <GridCard
          key={ card.key }
          card={ card }
          index={ start + i }
          count={ cards.length }
          layout={ layout }
          onOpen={ () =>
            card.scope ? onOpen(card.scope) : onPlay(sorted, start + i) }
          onPlay={ onPlay }
          onContextMenu={ onContextMenu } />)}
    </ul>
  </div>
}
