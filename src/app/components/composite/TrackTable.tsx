/* eslint-disable react-strict/no-nested-divs -- An element with a meaning of its own may not be given that of a grid's parts. */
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
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { useUI } from '../../contexts'
import type { Density, Grouping, Track, Sought } from '../../contexts'
import { useLatestHandlers } from '../../hooks/useLatestHandlers'
import { useRowDrop } from '../../hooks/useRowDrop'
import { useRowSelection } from '../../hooks/useRowSelection'
import type { ScrollWindow } from '../../hooks/useScrollWindow'
import { useTableLayout } from '../../hooks/useTableLayout'
import type { TableLayout } from '../../hooks/useTableLayout'
import { useFollow, useSought, useTableScroll } from '../../hooks/useTableScroll'
import type { FolderRow } from '../../services/folderTree'
import { setDragPayload } from '../../utils/dnd'
import { afterPointerRelease, focusSoon } from '../../utils/events'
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

type DropIndicatorProps = { readonly index: number }

interface TrackTableProps {
  readonly tracks: readonly Track[]

  /** Given and not looked up, so that the whole table can be a moment behind as one. */
  readonly grouping: Grouping
  readonly density:  Density

  /** A track to go to, if it is in the list; and to be told that it was looked for. */
  readonly sought?:  Sought | null
  readonly onFound?: () => void

  /** Which stay at this list it is, to have it scrolled as it was left when it is come back to. */
  readonly visit?: number

  /** What the list is narrowed to. A new search is read from the top. */
  readonly query?:       string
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

type Stretch = Pick<ScrollWindow, 'from' | 'to' | 'top'>

/**
 * The one row Tab reaches: the focused one, else the playing one, else the first that
 * can be seen. It has to be one there is, and the others may be scrolled out of the page.
 */
function tabStopOf ({ groups, placeOf, layout, metrics }: TableLayout, { from, to, top }: Stretch, ...wanted: readonly (string | null | undefined)[]): string | undefined {
  const isThere = (trackId: string) => {
    const place  = placeOf(trackId)
    const offset = place ? layout.rowTop(place.section, place.row) : -Infinity
    return offset + metrics.rowHeight > from && offset < to
  }

  const found = wanted.find(id =>
    id && isThere(id))
  if (found)
    return found

  const { start, end } = layout.sectionsIn(top, to)
  for (let section = start; section < end; section++) {
    const rows = layout.rowsIn(section, top, to)
    if (rows.start < rows.end)
      return groups[section]?.tracks[rows.start]?.id
  }
  return undefined
}

/** The line dragged rows would land on: before the row of this index. */
function DropIndicator ({ index }: DropIndicatorProps) {
  return <hr className='drop-indicator' style={{ transform: `translateY(calc(${index} * var(--row-h)))` }} />
}

function Table ({
  tracks,
  query,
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
  density,
  grouping: wanted,
  naturalOrder = null,
  visit,
  sought,
  onFound,
}: TrackTableProps) {
  const {
    columns, visible: visibleColumns, gridTemplate, toggleColumn, resizeColumn, reorderColumn, resetColumns, sort,
  } = useUI()

  const currentId = currentTrack?.id
  const table     = useTableLayout({ tracks, naturalOrder, density, grouping: wanted, visit })

  const { isReady, grouping, rowDensity, order, toggleSort, groups, collapsed, toggleGroup, visible, placeOf, metrics, layout } = table
  const { scrollRef, headRef, bodyRef, from, to, top, reveal }                                                                  = useTableScroll(table, {
    visit,
    contents: JSON.stringify([ query, sort ]),
    above:    folders?.length,
  })

  const selection                             = useRowSelection()
  const [ menu, setMenu ]                     = useState<ColumnMenuTarget | null>(null)
  const [ focusedId, setFocusedId ]           = useState<string | null>(null)
  const [ selectedFolder, setSelectedFolder ] = useState<string | null>(null)

  const visibleIds = useMemo(() =>
    visible.map(track =>
      track.id), [ visible ])

  const tabStopId = tabStopOf(table, { from, to, top }, focusedId, currentId)

  /**
   * Rows skeletons stand in for: ones on their way, never ones there are. Those of a long
   * list that only has to be put in order are there before a skeleton would be any use.
   */
  const showSkeleton = isLoading && (!isReady || tracks.length === 0)

  const focusOn = (trackId: string) => {
    setFocusedId(trackId)
    focusSoon(() =>
      scrollRef.current?.querySelector<HTMLElement>(`[data-track-id="${CSS.escape(trackId)}"]`))
  }

  /** Move focus to the row at `index` of what is showing, mounting it if need be. */
  const focusRow = (index: number, event: KeyboardEvent) => {
    const track = visible[Math.max(0, Math.min(index, visible.length - 1))]
    if (!track)
      return

    reveal(track.id)
    if (event.shiftKey)
      selection.select(track.id, visibleIds, { range: true, toggle: false })
    focusOn(track.id)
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
    onPlay(visible, placeOf(track.id)?.index ?? 0)
  }

  /** Left and Right mirror the sidebar tree: into the group, or out to its heading. */
  const closeGroupOf = (track: Track) => {
    const place = placeOf(track.id)
    const group = place && groups[place.section]
    if (!group || grouping === 'none')
      return

    toggleGroup(group.key, false)
    focusSoon(() =>
      scrollRef.current?.querySelector<HTMLElement>(`[data-group-key="${CSS.escape(group.key)}"] .group-toggle`))
  }

  const handleRowKey = (track: Track, event: KeyboardEvent) => {
    const index = placeOf(track.id)?.index ?? 0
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

  useSought(table, { sought, onFound, reveal, focus: focusOn })
  useFollow(reveal, isReady ? currentId : undefined, visit)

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
    '--track-grid':  gridTemplate,
    '--row-h':       `${metrics.rowHeight}px`,
    '--group-h':     `${metrics.headingHeight}px`,
    '--group-h-sm':  `${metrics.collapsedHeight}px`,
    '--group-least': `${metrics.leastHeight}px`,
  } as CSSProperties

  const rowContext: RowContext = {
    columns:     visibleColumns,
    density:     rowDensity,
    handlers,
    rowHeight:   metrics.rowHeight,
    currentId,
    isPlaying,
    tabStopId,
    isSelected:  selection.isSelected,
    ariaIndexOf: trackId =>
      (placeOf(trackId)?.index ?? 0) + ARIA_FIRST_ROW,
  }

  return <div
    className='track-table'
    style={ style }
    data-density={ rowDensity }
    data-grouping={ grouping }
    aria-label='Tracks'
    aria-colcount={ visibleColumns.length }
    aria-rowcount={ visible.length + ARIA_FIRST_ROW - 1 }
    aria-busy={ isLoading || undefined }
    aria-multiselectable='true'
    role='grid'>
    <div ref={ scrollRef } className='track-scroll' role='presentation'>
      <div ref={ headRef } className='track-header' role='rowgroup'>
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
      </div>

      <FolderRows
        folders={ folders }
        columnCount={ visibleColumns.length }
        scroller={ scrollRef }
        selectedPath={ selectedFolder }
        onSelect={ setSelectedFolder }
        onOpen={ navigate } />

      <div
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

        {dropIndex !== null && <DropIndicator index={ dropIndex } />}
      </div>
    </div>

    <ColumnMenu
      target={ menu }
      columns={ columns }
      toggleColumn={ toggleColumn }
      resetColumns={ resetColumns }
      onClose={ () =>
        setMenu(null) } />
  </div>
}
