/**
 * TrackTable — the main music list.
 *
 * A sortable, reorderable, resizable grid with four grouping modes
 * (`none` / `album` / `artist` / `path`) and three densities.
 *
 * One scroll container owns everything: the column header is its first child
 * and sticky, then the folder rows, then the tracks. The tracks are *windowed* —
 * `utils/trackLayout` knows where every row would be, and only the ones near
 * the viewport exist. That holds for grouped views too: each group is a section
 * of its full height, so its heading sticks and collapses like any other, with
 * only its visible rows inside.
 *
 * Clicking a row selects it — plainly, or with Ctrl/Cmd and Shift for the usual
 * file-manager multi-selection — and double-clicking plays. What plays is the
 * list exactly as it is on screen, so "next" is always the row below.
 */
/* eslint-disable react-strict/no-style-prop -- Every `style` here carries
   geometry CSS cannot know: the column template, and where each section is. */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { useUI } from '../../contexts'
import type { Track } from '../../contexts'
import { useLatestHandlers } from '../../hooks/useLatestHandlers'
import { useRowDrop } from '../../hooks/useRowDrop'
import { useRowSelection } from '../../hooks/useRowSelection'
import { useScrollWindow } from '../../hooks/useScrollWindow'
import { useTableLayout } from '../../hooks/useTableLayout'
import type { FolderRow } from '../../services/folderTree'
import { setDragPayload } from '../../utils/dnd'
import { afterPointerRelease } from '../../utils/events'
import type { PopoverPoint } from '../atomic/Popover'
import { FolderRows } from './FolderRows'
import { SkeletonRow } from './TrackRow'
import type { RowHandlers } from './TrackRow'
import { TrackSection } from './TrackSection'
import type { RowContext } from './TrackSection'
import { ColumnMenu, HeaderCell } from './TrackTableColumns'
import type { ColumnMenuTarget } from './TrackTableColumns'


const SKELETON_ROW_COUNT = 20

/** One array, or a default would be a new prop on every render. */
const NO_ROOTS: readonly string[] = []

/** The header is the grid's first row, so the first track is its second. */
const ARIA_FIRST_ROW = 2

/**
 * See module docstring. Memoised because the view around it re-renders for
 * things that have nothing to do with the list, like the volume.
 */
export const TrackTable = memo(Table)

interface TrackTableProps {
  readonly tracks:       readonly Track[]
  readonly isLoading:    boolean
  readonly currentTrack: Track | null
  readonly isPlaying:    boolean

  /** Play `list` — everything showing, as it is showing — from `index`. */
  readonly onPlay:         (list: readonly Track[], index: number) => void
  readonly onContextMenu?: (tracks: readonly Track[], point: PopoverPoint) => void
  readonly onNavigate?:    (path: string | null) => void

  /** Take tracks out of this list. Absent where there is no list to leave. */
  readonly onRemove?: (trackIds: readonly string[]) => void

  /** Move tracks to sit before `beforeId`, for lists whose order is the user's. */
  readonly onReorder?: (trackIds: readonly string[], beforeId: string | null) => void
  readonly roots?:     readonly string[]

  /**
   * Subfolders to list above the tracks. The caller decides whether there are
   * any — this component only decides where they go.
   */
  readonly folders?: readonly FolderRow[]

  /**
   * Names a list whose given order is the answer (the queue, the history, a
   * playlist), so the table shows it as handed in rather than sorted.
   */
  readonly naturalOrder?: string | null
}

/** Scroll `element` the least it takes to show `[top, top + height)`. */
function scrollIntoView (element: HTMLElement, top: number, height: number, margin: number): void {
  if (top - margin < element.scrollTop)
    element.scrollTop = top - margin
  else if (top + height > element.scrollTop + element.clientHeight)
    element.scrollTop = top + height - element.clientHeight
}

function Table ({
  tracks,
  isLoading,
  currentTrack,
  isPlaying,
  onPlay,
  onContextMenu,
  onNavigate,
  onRemove,
  onReorder,
  roots = NO_ROOTS,
  folders,
  naturalOrder = null,
}: TrackTableProps) {
  const {
    columns, visible: visibleColumns, gridTemplate, toggleColumn, resizeColumn, reorderColumn, resetColumns,
  } = useUI()

  const scrollRef = useRef<HTMLDivElement>(null)
  const bodyRef   = useRef<HTMLDivElement>(null)

  const {
    grouping, rowDensity, order, toggleSort, groups, collapsed, toggleGroup, visible, places, metrics, layout,
  } = useTableLayout(tracks, naturalOrder)

  const { from, to }                          = useScrollWindow(scrollRef, bodyRef)
  const selection                             = useRowSelection()
  const [ menu, setMenu ]                     = useState<ColumnMenuTarget | null>(null)
  const [ focusedId, setFocusedId ]           = useState<string | null>(null)
  const [ selectedFolder, setSelectedFolder ] = useState<string | null>(null)

  const visibleIds = useMemo(() =>
    visible.map(track =>
      track.id), [ visible ])

  /** The Tab stop: the focused row, else the playing one, else the first. */
  const tabStopId = [ focusedId, currentTrack?.id ].find(id =>
    id && places.has(id)) ?? visible[0]?.id

  /** Rows skeletons stand in for — an empty list only, never over cached ones. */
  const showSkeleton = isLoading && tracks.length === 0

  const reveal = useCallback((trackId: string, centre = false) => {
    const scroller = scrollRef.current
    const place    = places.get(trackId)
    if (!scroller || !place)
      return

    const top = (bodyRef.current?.offsetTop ?? 0) + layout.rowTop(place.section, place.row)
    if (centre)
      scroller.scrollTop = top - (scroller.clientHeight - metrics.rowHeight) / 2
    else
      scrollIntoView(scroller, top, metrics.rowHeight, bodyRef.current?.offsetTop ?? 0)
  }, [ places, layout, metrics ])

  /** Move focus to the row at `index` of what is showing, mounting it if need be. */
  const focusRow = (index: number, event: KeyboardEvent) => {
    const track = visible[Math.max(0, Math.min(index, visible.length - 1))]
    if (!track)
      return

    setFocusedId(track.id)
    reveal(track.id)
    if (event.shiftKey)
      selection.select(track.id, visibleIds, { range: true, toggle: false })

    requestAnimationFrame(() =>
      scrollRef.current
        ?.querySelector<HTMLElement>(`[data-track-id="${CSS.escape(track.id)}"]`)
        ?.focus({ preventScroll: true }))
  }

  /** The selection, if `track` is part of it; otherwise just `track`. */
  const targetsOf = (track: Track): readonly Track[] =>
    selection.isSelected(track.id)
      ? visible.filter(candidate =>
        selection.isSelected(candidate.id))
      : [ track ]

  const play = (track: Track) => {
    selection.replace([ track.id ])
    setSelectedFolder(null)
    onPlay(visible, places.get(track.id)?.index ?? 0)
  }

  /** Left and Right mirror the sidebar tree: into the group, or out to its heading. */
  const closeGroupOf = (track: Track) => {
    const place = places.get(track.id)
    const group = place && groups[place.section]
    if (!group || grouping === 'none')
      return

    toggleGroup(group.key, false)
    requestAnimationFrame(() =>
      scrollRef.current
        ?.querySelector<HTMLElement>(`[data-group-key="${CSS.escape(group.key)}"] .group-toggle`)
        ?.focus())
  }

  const handleRowKey = (track: Track, event: KeyboardEvent) => {
    const index = places.get(track.id)?.index ?? 0
    const page  = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / metrics.rowHeight) - 2)

    const actions: Readonly<Record<string, () => void>> = {
      ArrowDown: () =>
        focusRow(index + 1, event),
      ArrowUp: () =>
        focusRow(index - 1, event),
      PageDown: () =>
        focusRow(index + page, event),
      PageUp: () =>
        focusRow(index - page, event),
      Home: () =>
        focusRow(0, event),
      End: () =>
        focusRow(visible.length - 1, event),
      Enter: () =>
        play(track),
      ArrowLeft: () =>
        closeGroupOf(track),
      Escape: selection.clear,
      Delete: () =>
        onRemove?.(targetsOf(track).map(({ id }) =>
          id)),
    }

    const isModified = event.ctrlKey || event.metaKey || event.altKey
    const action     = isModified
      ? event.key === 'a' && !event.altKey
        ? () =>
          selection.replace(visibleIds)
        : undefined
      : actions[event.key]
    if (!action)
      return

    event.preventDefault()
    event.stopPropagation()
    action()
  }

  const handlers = useLatestHandlers({
    onClick: (track: Track, event: MouseEvent) => {
      setSelectedFolder(null)
      selection.select(track.id, visibleIds, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey })
    },
    onDoubleClick: play,
    onContextMenu: (track: Track, event: MouseEvent) => {
      event.preventDefault()

      // Right-clicking outside the selection moves it, so the menu always acts
      // on what is highlighted.
      const targets = targetsOf(track)
      if (!selection.isSelected(track.id))
        selection.replace([ track.id ])

      const point = { x: event.clientX, y: event.clientY }
      afterPointerRelease(event.buttons, () =>
        onContextMenu?.(targets, point))
    },
    onDragStart: (track: Track, event: DragEvent) => {
      const targets = targetsOf(track)
      if (!selection.isSelected(track.id))
        selection.replace([ track.id ])

      setDragPayload(event.dataTransfer, {
        kind:     'tracks',
        trackIds: targets.map(({ id }) =>
          id),
        label: targets.length > 1 ? `${targets.length} tracks` : track.title,
      })
    },
    onFocus: (track: Track) =>
      setFocusedId(track.id),
    onKeyDown: handleRowKey,
  } satisfies RowHandlers)

  // Keep the playing track in view — when it changes, not whenever the list
  // does: a scan adding rows must not yank the page back from where it is.
  const revealCurrent   = useRef(reveal)
  revealCurrent.current = reveal
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Scrolls to the row that started playing; an imperative scroll no render can express.
  useEffect(() => {
    if (currentTrack)
      revealCurrent.current(currentTrack.id, true)
  }, [ currentTrack?.id ])

  const { dropIndex, dropHandlers } = useRowDrop({
    body:      bodyRef,
    rows:      visible,
    rowHeight: metrics.rowHeight,
    // Only means something while the list is showing its own order.
    onReorder: order === null ? onReorder : undefined,
  })

  const navigate = (path: string | null) =>
    onNavigate?.(path)
  const playGroup = (list: readonly Track[]) =>
    onPlay(list, 0)

  const sections = layout.sectionsIn(from, to)
  const style    = {
    '--track-grid': gridTemplate,
    '--row-h':      `${metrics.rowHeight}px`,
    '--group-h':    `${metrics.headingHeight}px`,
    '--group-h-sm': `${metrics.collapsedHeight}px`,
  } as CSSProperties

  const rowContext: RowContext = {
    columns:     visibleColumns,
    density:     rowDensity,
    handlers,
    rowHeight:   metrics.rowHeight,
    currentId:   currentTrack?.id,
    isPlaying,
    tabStopId,
    isSelected:  selection.isSelected,
    ariaIndexOf: trackId =>
      (places.get(trackId)?.index ?? 0) + ARIA_FIRST_ROW,
  }

  return <section
    className='track-table'
    style={ style }
    data-density={ rowDensity }
    aria-label='Tracks'
    aria-colcount={ visibleColumns.length }
    aria-rowcount={ visible.length + ARIA_FIRST_ROW - 1 }
    aria-busy={ isLoading || undefined }
    aria-multiselectable='true'
    role='grid'>
    <div ref={ scrollRef } className='track-scroll' role='presentation'>
      <header className='track-header' role='rowgroup'>
        <div className='track-header-row' aria-rowindex={ 1 } role='row'>
          {visibleColumns.map(column =>
            <HeaderCell
              key={ column.key }
              column={ column }
              order={ order }
              onSort={ toggleSort }
              onResize={ resizeColumn }
              onReorder={ reorderColumn }
              onContextMenu={ (key, point) =>
                setMenu({ key, point }) } />
          )}
        </div>
      </header>

      <FolderRows
        folders={ folders }
        selectedPath={ selectedFolder }
        onSelect={ setSelectedFolder }
        onOpen={ navigate } />

      <section
        ref={ bodyRef }
        className='track-body'
        style={{ height: showSkeleton ? SKELETON_ROW_COUNT * metrics.rowHeight : layout.height }}
        role='presentation'
        { ...dropHandlers }>
        {showSkeleton
          ? Array.from({ length: SKELETON_ROW_COUNT }, (_, i) =>
            <SkeletonRow key={ i } columns={ visibleColumns } top={ i * metrics.rowHeight } />)
          : groups.slice(sections.start, sections.end).map((group, i) =>
            <TrackSection
              key={ group.key }
              group={ group }
              grouping={ grouping }
              collapsed={ collapsed.has(group.key) }
              roots={ roots }
              rows={ layout.rowsIn(sections.start + i, from, to) }
              context={ rowContext }
              { ...layout.section(sections.start + i) }
              onToggle={ toggleGroup }
              onNavigate={ navigate }
              onPlay={ playGroup } />)
        }

        {dropIndex !== null &&
          <hr className='drop-indicator' style={{ transform: `translateY(${dropIndex * metrics.rowHeight}px)` }} />
        }
      </section>
    </div>

    <ColumnMenu
      target={ menu }
      columns={ columns }
      toggleColumn={ toggleColumn }
      resetColumns={ resetColumns }
      onClose={ () =>
        setMenu(null) } />
  </section>
}
