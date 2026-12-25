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
import { useEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useSettings, useUI } from '../../contexts'
import type { GridDensity, Grouping, GroupScope, Track, Sought } from '../../contexts'
import { useArranged } from '../../hooks/useArranged'
import type { Arrangement } from '../../hooks/useArranged'
import { useElementWidth } from '../../hooks/useElementWidth'
import { useScrollAnchor } from '../../hooks/useScrollAnchor'
import { useScrollWindow } from '../../hooks/useScrollWindow'
import { TITLE_ORDER, useSortOrder } from '../../hooks/useSortOrder'
import { setDragPayload } from '../../utils/dnd'
import type { DragPayload } from '../../utils/dnd'
import { afterPointerRelease, focusSoon } from '../../utils/events'
import { bucketKey } from '../../utils/grouping'
import { layoutGrid } from '../../utils/gridLayout'
import type { GridLayout } from '../../utils/gridLayout'
import type { GroupBlock } from '../../utils/grouping'
import { basename } from '../../utils/paths'
import type { PopoverPoint } from '../atomic/Popover'
import { MediaCard } from './MediaCard'


const MIN_CARD_WIDTH: Readonly<Record<GridDensity, number>> = { 'grid-sm': 128, 'grid-lg': 200 }

/** The two lines under a cover and the card's padding, at the normal type size. */
const CAPTION_HEIGHT = 52

const GAP = 8

const NOTHING: Pick<Arrangement, 'grouping' | 'groups' | 'tracks' | 'indexOf'> = { grouping: 'none', groups: [], tracks: [], indexOf: new Map() }

interface LibraryGridProps {

  /** A track to go to, or to what it is in; and to be told that it was looked for. */
  readonly sought?:  Sought | null
  readonly onFound?: () => void

  /** Which stay at this list it is, to have it scrolled as it was left when it is come back to. */
  readonly visit?: number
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

/** The cards of an arrangement, without making any of them yet. */
function cardsOf (arrangement: Arrangement | null) {
  const { grouping, groups, tracks, indexOf } = arrangement ?? NOTHING

  return grouping === 'none'
    ? {
      sorted: tracks,
      count:  tracks.length,
      cardAt: (index: number) =>
        trackCard(tracks[index]!),
      indexOf: (key: string) =>
        indexOf.get(key) ?? -1,
    }
    : {
      sorted: tracks,
      count:  groups.length,
      cardAt: (index: number) =>
        bucketCard(groups[index]!, grouping),
      indexOf: (key: string) =>
        groups.findIndex(group =>
          group.key === key),
    }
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

const bucketCard = ({ key, label, subtitle, tracks }: GroupBlock, grouping: Exclude<Grouping, 'none'>): Card =>
  ({
    key,
    subtitle,
    tracks,
    title: grouping === 'path' ? basename(label) : label,
    drag:  { kind: 'group', grouping, key, label },
    scope: { grouping, key, label },
  })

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

export function LibraryGrid ({ visit, sought, onFound, tracks, query, grouping, density, onOpen, onPlay, onContextMenu }: LibraryGridProps) {
  const scrollRef         = useRef<HTMLDivElement>(null)
  const listRef           = useRef<HTMLUListElement>(null)
  const { sort, setSort } = useUI()
  const { fontScale }     = useSettings()
  const { order }         = useSortOrder({
    sort, setSort, naturalOrder: null, fallback: grouping === 'none' ? TITLE_ORDER : null,
  })
  const arrangement       = useArranged(tracks, order, grouping)

  // Cards are made as they come into view; there may be as many as tracks.
  const { count, cardAt, indexOf, sorted } = useMemo(() =>
    cardsOf(arrangement), [ arrangement ])

  const width  = useElementWidth(scrollRef)
  const layout = useMemo(() =>
    layoutGrid(count, {
      width,
      minCardWidth:  MIN_CARD_WIDTH[density],
      captionHeight: CAPTION_HEIGHT * fontScale,
      gap:           GAP,
    }), [ count, width, density, fontScale ])

  const { from, to, ...position } = useScrollWindow(scrollRef, listRef, arrangement?.name)
  useScrollAnchor(scrollRef, listRef, position, {
    visit,
    layout,
    isReady:  arrangement !== null,
    contents: JSON.stringify([ query, sort, grouping ]),
    at:       top => {
      const index = layout.cardsIn(top, top + 1).start
      return index < count ? [ cardAt(index).key ] : []
    },
    offsetOf: key => {
      const index = indexOf(key)
      return index < 0 ? undefined : layout.position(index).y
    },
  })

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Scrolls to a card, once there is one; an imperative scroll no render can express.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!sought || !arrangement || !scroller)
      return

    const index = indexOf(grouping === 'none' ? sought.track.id : bucketKey(sought.track, grouping))
    if (index < 0)
      return

    scroller.scrollTop = layout.position(index).y - scroller.clientHeight / 3
    focusSoon(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"] .card-open`))
    onFound?.()
  }, [ sought, arrangement ])

  const { start, end } = layout.cardsIn(from, to)
  const cards          = Array.from({ length: end - start }, (_, i) =>
    cardAt(start + i))

  /** Arrow keys move between cards the way they are laid out. */
  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const step  = steps(layout.columns)[event.key]
    const index = Number((event.target as HTMLElement).closest('li')?.dataset.index)
    const next  = index + (step ?? NaN)
    if (event.altKey || !(next >= 0 && next < count))
      return

    event.preventDefault()
    listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"] .card-open`)?.focus()
  }

  return <div ref={ scrollRef } className='library-grid-scroll'>
    <ul ref={ listRef } className='library-grid' style={{ height: layout.height }} onKeyDown={ handleKeyDown }>
      {cards.map((card, i) =>
        <GridCard
          key={ card.key }
          card={ card }
          index={ start + i }
          count={ count }
          layout={ layout }
          onOpen={ () =>
            card.scope ? onOpen(card.scope) : onPlay(sorted, start + i) }
          onPlay={ onPlay }
          onContextMenu={ onContextMenu } />)}
    </ul>
  </div>
}
