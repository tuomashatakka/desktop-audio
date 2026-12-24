/* eslint-disable react-strict/no-style-prop -- A windowed row's offset is
   geometry computed at run time. */
import { memo } from 'react'
import type { CSSProperties, DragEvent, KeyboardEvent, MouseEvent } from 'react'
import type { ColumnConfig } from '../../hooks/useColumnConfig'
import type { RowDensity, Track } from '../../contexts'
import { Icon } from '../atomic/Icon'
import { Skeleton } from '../atomic/Skeleton'
import { cellValue } from './TrackTableColumns'


/**
 * One track.
 *
 * Memoised, and given nothing that changes unless this row does — so clicking,
 * scrolling and playing re-render the one or two rows they are about. Clicking
 * selects and double-clicking plays: a single click used to play, which made
 * picking three tracks to drag somewhere impossible without playing all three.
 */
export const TrackRow = memo(({
  track, columns, density, handlers, index, top, ariaIndex, active, playing, selected, tabStop,
}: TrackRowProps) =>
  <div
    className='track-row'
    style={ rowStyle(top) }
    data-active={ active || undefined }
    data-selected={ selected || undefined }
    data-track-id={ track.id }
    aria-current={ active || undefined }
    aria-rowindex={ ariaIndex }
    aria-selected={ selected }
    role='row'
    draggable
    tabIndex={ tabStop ? 0 : -1 }
    onClick={ event =>
      handlers.onClick(track, event) }
    onDoubleClick={ () =>
      handlers.onDoubleClick(track) }
    onContextMenu={ event =>
      handlers.onContextMenu(track, event) }
    onDragStart={ event =>
      handlers.onDragStart(track, event) }
    onFocus={ () =>
      handlers.onFocus(track) }
    onKeyDown={ event =>
      handlers.onKeyDown(track, event) }>
    {columns.map(column =>
      <span key={ column.key } className={ `col-${column.key}` } role='gridcell'>
        {column.key === 'index' && active
          ? <Icon name={ playing ? 'play' : 'pause' } />
          : cellValue(track, column.key, index, density)}
      </span>
    )}
  </div>)

/** Placeholder bar width for a text cell while the row is loading. */
const SKELETON_TEXT_WIDTH = '60%'

/** What a row reports. One stable object, shared by every row in the table. */
export interface RowHandlers {
  readonly onClick:       (track: Track, event: MouseEvent) => void
  readonly onDoubleClick: (track: Track) => void
  readonly onContextMenu: (track: Track, event: MouseEvent) => void
  readonly onDragStart:   (track: Track, event: DragEvent) => void
  readonly onFocus:       (track: Track) => void
  readonly onKeyDown:     (track: Track, event: KeyboardEvent) => void
}

interface TrackRowProps {
  readonly track:    Track
  readonly columns:  readonly ColumnConfig[]
  readonly density:  RowDensity
  readonly handlers: RowHandlers

  /** Zero-based place in its section, which is the number it shows. */
  readonly index: number

  /** Distance from the top of its section's rows. */
  readonly top: number

  /** One-based place in the whole table, for assistive technology. */
  readonly ariaIndex: number

  readonly active:   boolean
  readonly playing:  boolean
  readonly selected: boolean

  /** The one row that Tab reaches; arrow keys do the rest. */
  readonly tabStop: boolean
}

interface SkeletonRowProps {
  readonly columns: readonly ColumnConfig[]
  readonly top:     number
}

const rowStyle = (top: number): CSSProperties =>
  ({ transform: `translateY(${top}px)` })

TrackRow.displayName = 'TrackRow'

/** Placeholder row shown while the list is still empty and a scan is running. */
export function SkeletonRow ({ columns, top }: SkeletonRowProps) {
  return <div className='track-row' style={ rowStyle(top) } aria-hidden='true'>
    {columns.map(({ key }) =>
      <span key={ key } className={ `col-${key}` }>
        <Skeleton
          width={ key === 'art' ? 'var(--art)' : SKELETON_TEXT_WIDTH }
          height={ key === 'art' ? 'var(--art)' : undefined } />
      </span>
    )}
  </div>
}
