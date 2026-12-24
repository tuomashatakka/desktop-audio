/* eslint-disable react-strict/no-style-prop -- Where a windowed section is, and
   how tall, is geometry computed at run time. */
import type { Grouping, RowDensity, Track } from '../../contexts'
import type { ColumnConfig } from '../../hooks/useColumnConfig'
import type { GroupBlock } from '../../utils/grouping'
import type { Span } from '../../utils/trackLayout'
import { TrackGroupHeading } from './TrackGroupHeading'
import { TrackRow } from './TrackRow'
import type { RowHandlers } from './TrackRow'


/** What every row in the table shares, whichever section it is in. */
export interface RowContext {
  readonly columns:   readonly ColumnConfig[]
  readonly density:   RowDensity
  readonly handlers:  RowHandlers
  readonly rowHeight: number
  readonly currentId: string | undefined
  readonly isPlaying: boolean

  /** The one row that Tab reaches; arrow keys do the rest. */
  readonly tabStopId:  string | undefined
  readonly isSelected: (trackId: string) => boolean

  /** One-based place in the whole table, for assistive technology. */
  readonly ariaIndexOf: (trackId: string) => number
}

interface TrackSectionProps {
  readonly group:     GroupBlock
  readonly grouping:  Grouping
  readonly collapsed: boolean
  readonly roots:     readonly string[]
  readonly top:       number
  readonly height:    number

  /** The rows near the viewport, which are the ones that exist. */
  readonly rows:       Span
  readonly context:    RowContext
  readonly onToggle:   (key: string, all: boolean) => void
  readonly onNavigate: (path: string | null) => void
  readonly onPlay:     (tracks: readonly Track[]) => void
}

/**
 * One group of the table at its full height, with only its visible rows in it.
 *
 * Placed by an inset, where rows and cards are placed by a transform: its heading
 * is sticky, and that goes by where things are laid out, not where they are drawn.
 */
export function TrackSection ({
  group, grouping, collapsed, roots, top, height, rows, context, onToggle, onNavigate, onPlay,
}: TrackSectionProps) {
  const { columns, density, handlers, rowHeight, currentId, isPlaying, tabStopId, isSelected, ariaIndexOf } = context

  return <section
    className='track-group'
    style={{ insetBlockStart: top, height }}
    data-grouping={ grouping }
    data-collapsed={ collapsed || undefined }
    data-group-key={ group.key }
    aria-label={ grouping === 'none' ? undefined : group.label }
    role='rowgroup'>
    {grouping !== 'none' &&
      <TrackGroupHeading
        group={ group }
        grouping={ grouping }
        collapsed={ collapsed }
        roots={ roots }
        columnCount={ columns.length }
        onToggle={ onToggle }
        onNavigate={ onNavigate }
        onPlay={ onPlay } />
    }

    {group.tracks.slice(rows.start, rows.end).map((track, i) =>
      <TrackRow
        key={ track.id }
        track={ track }
        columns={ columns }
        density={ density }
        handlers={ handlers }
        index={ rows.start + i }
        top={ (rows.start + i) * rowHeight }
        ariaIndex={ ariaIndexOf(track.id) }
        active={ track.id === currentId }
        playing={ isPlaying && track.id === currentId }
        selected={ isSelected(track.id) }
        tabStop={ track.id === tabStopId } />)}
  </section>
}
