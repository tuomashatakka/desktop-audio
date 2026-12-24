/**
 * The track table's columns: what a cell shows, and the header that sorts,
 * resizes, reorders and hides it.
 *
 * Split out of `TrackTable` because none of it depends on the table's state —
 * a cell renderer takes a track, a header takes one column — and keeping it
 * here leaves that file about the list rather than about its columns.
 */
import { useRef } from 'react'
import type { KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { ColumnKey, ColumnConfig } from '../../hooks/useColumnConfig'
import type { RowDensity, SortOrder, Track } from '../../contexts'
import type { SortKey } from '../../utils/order'
import { AlbumArt } from '../atomic/AlbumArt'
import { Popover } from '../atomic/Popover'
import type { PopoverPoint } from '../atomic/Popover'
import { Button } from '../atomic/Button'
import { Icon } from '../atomic/Icon'
import { formatDate, formatTime, isoDuration } from '../../utils/time'
import { afterPointerRelease, listenAll } from '../../utils/events'


/** A column narrower than this can no longer show its own label. */
const MIN_COLUMN_WIDTH = 48

/** Bytes per unit, for the size column. */
const BYTES_PER_KB = 1024
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB

/** Below one full megabyte the size column falls back to kilobytes. */
const MIN_MB_FOR_MB_UNIT = 1

/** Column renderers keep adding a column from inflating one giant switch. */
const CELL_RENDERERS: Record<ColumnKey, CellRenderer> = {
  art: track =>
    <AlbumArt artId={ track.artId } color={ track.coverColor } />,
  index: (_track, index) =>
    index + 1,
  title: (track, _index, density) =>
    density === 'relaxed'
      ? <>
        <strong>{track.title}</strong>

        <small>
          {track.artist}
          {track.album ? ` — ${track.album}` : ''}
        </small>
      </>
      : track.title,
  artist: track =>
    track.artist,
  album: track =>
    track.album,
  year: track =>
    track.year ?? '',
  genre: track =>
    track.genre ?? '',
  duration: track =>
    <time dateTime={ isoDuration(track.duration) }>{formatTime(track.duration)}</time>,
  format: track =>
    track.format?.toUpperCase() ?? '',
  size: track =>
    formatSize(track.size),
  trackNumber: track =>
    track.trackNumber ?? '',
  rating: track =>
    track.rating
      ? <span aria-label={ `${track.rating} out of 5` } role='img'>{'★'.repeat(track.rating)}</span>
      : '',
  bpm: track =>
    track.bpm ? Math.round(track.bpm) : '',
  addedAt: track =>
    track.addedAt ? formatDate(track.addedAt) : '',
  playCount: track =>
    track.playCount ?? '',
  playedAt: track =>
    track.playedAt ? formatDate(track.playedAt) : '',
  path: track =>
    track.path,
}

/** Private to the header, so a column never lands where a track was wanted. */
const COLUMN_MIME = 'application/x-desktop-audio-column'

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

/** Which column the menu was opened on, and where the pointer was. */
export interface ColumnMenuTarget {
  readonly key:   ColumnKey
  readonly point: PopoverPoint
}

type CellRenderer = (track: Track, index: number, density: RowDensity) => React.ReactNode

interface HeaderCellProps {
  readonly column:        ColumnConfig
  readonly order:         SortOrder | null
  readonly onSort:        (key: SortKey) => void
  readonly onResize:      (key: ColumnKey, width: string) => void
  readonly onReorder:     (from: ColumnKey, to: ColumnKey) => void
  readonly onContextMenu: (key: ColumnKey, point: PopoverPoint) => void
}

interface ColumnMenuProps {
  readonly target:       ColumnMenuTarget | null
  readonly columns:      readonly ColumnConfig[]
  readonly toggleColumn: (key: ColumnKey) => void
  readonly resetColumns: () => void
  readonly onClose:      () => void
}

/** Human-readable file size in MB (or KB below 1 MB); `—` when unknown. */
function formatSize (bytes: number): string {
  if (!bytes)
    return '—'

  const mb = bytes / BYTES_PER_MB
  return mb >= MIN_MB_FOR_MB_UNIT
    ? `${mb.toFixed(1)} MB`
    : `${Math.round(bytes / BYTES_PER_KB)} KB`
}

/** Art and index columns carry no orderable value. */
function isSortableKey (key: ColumnKey): key is ColumnKey & SortKey {
  return key !== 'art' && key !== 'index'
}

export function cellValue (track: Track, key: ColumnKey, index: number, density: RowDensity): React.ReactNode {
  return CELL_RENDERERS[key](track, index, density)
}

/**
 * One column header: click to sort, drag to reorder, drag the edge to resize.
 *
 * A resize drag writes the grid template straight onto the table and stores the
 * width once, on release — the alternative is re-rendering every row on screen
 * for each pixel the pointer moves.
 */
export function HeaderCell ({ column, order, onSort, onResize, onReorder, onContextMenu }: HeaderCellProps) {
  const { key } = column
  const ref     = useRef<HTMLDivElement>(null)
  const sorted  = order?.key === key

  const sort = () => {
    if (isSortableKey(key))
      onSort(key)
  }

  const startResize = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()

    const cell  = ref.current
    const table = cell?.closest<HTMLElement>('.track-table')
    const cells = [ ...cell?.parentElement?.children ?? [] ]
    if (!cell || !table)
      return

    const handle     = event.currentTarget
    const startX     = event.clientX
    const startWidth = cell.getBoundingClientRect().width
    const template   = table.style.getPropertyValue('--track-grid').split(' ')
    const widthAt    = (x: number) =>
      `${Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + x - startX))}px`

    handle.setPointerCapture(event.pointerId)

    // Bound for the gesture only; letting go disposes both at once.
    const drag = listenAll(handle, {
      pointermove: move =>
        table.style.setProperty('--track-grid', template.with(cells.indexOf(cell), widthAt((move as PointerEvent).clientX)).join(' ')),
      lostpointercapture: end => {
        drag.dispose()
        onResize(key, widthAt((end as PointerEvent).clientX))
      },
    })
  }

  const openMenu = (event: MouseEvent) => {
    event.preventDefault()

    const point = { x: event.clientX, y: event.clientY }
    afterPointerRelease(event.buttons, () =>
      onContextMenu(key, point))
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // Shift+F10 and the Menu key are the keyboard's context menu; without
    // them the extra columns are reachable by pointer only.
    if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
      const box = ref.current?.getBoundingClientRect()

      event.preventDefault()
      onContextMenu(key, { x: box?.left ?? 0, y: box?.bottom ?? 0 })
    }
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      sort()
    }
  }

  return <div
    ref={ ref }
    className={ `track-column-header col-${key}` }
    data-sorted={ sorted || undefined }
    aria-label={ column.name ?? column.label }
    aria-sort={ sorted ? ARIA_SORT[order.dir] : undefined }
    role='columnheader'
    draggable
    tabIndex={ isSortableKey(key) ? 0 : undefined }
    onClick={ sort }
    onContextMenu={ openMenu }
    onDragStart={ event => {
      event.dataTransfer.setData(COLUMN_MIME, key)
      event.dataTransfer.effectAllowed = 'move'
    } }
    onDragOver={ event => {
      if (event.dataTransfer.types.includes(COLUMN_MIME))
        event.preventDefault()
    } }
    onDrop={ event => {
      const from = event.dataTransfer.getData(COLUMN_MIME) as ColumnKey
      if (from)
        onReorder(from, key)
    } }
    onKeyDown={ handleKeyDown }>
    <span className={ column.label ? 'label' : 'sr-only' }>{column.label || column.name}</span>
    {sorted && <Icon className='sort-direction' name='chevron-right' />}

    <span
      className='resize-handle'
      aria-hidden='true'
      onClick={ event =>
        event.stopPropagation() }
      onPointerDown={ startResize } />
  </div>
}

/**
 * Pointer-positioned popover listing every column, plus a reset button.
 *
 * `target` is the column the menu was opened *on*, which earns it a one-click
 * hide above the list: the checkbox for it is in there somewhere, but "hide
 * the one I right-clicked" is the reason the menu was opened at all.
 */
export function ColumnMenu ({ target, columns, toggleColumn, resetColumns, onClose }: ColumnMenuProps) {
  const targetColumn = columns.find(column =>
    column.key === target?.key)

  return <Popover open={ target !== null } point={ target?.point ?? null } onClose={ onClose }>
    <fieldset className='config-menu'>
      <legend>Columns</legend>

      {targetColumn && !targetColumn.fixed &&
        <Button
          type='button'
          variant='ghost'
          size='sm'
          onClick={ () => {
            toggleColumn(targetColumn.key)
            onClose()
          } }>
          {`Hide ${targetColumn.name ?? targetColumn.label}`}
        </Button>
      }

      {columns.map(column =>
        <label key={ column.key }>
          <input
            type='checkbox'
            checked={ column.visible }
            disabled={ column.fixed }
            onChange={ () =>
              toggleColumn(column.key) } />

          {column.name ?? column.label}
        </label>
      )}

      <Button type='button' variant='ghost' size='sm' onClick={ resetColumns }>Reset</Button>
    </fieldset>
  </Popover>
}
