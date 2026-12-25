/* eslint-disable react-strict/no-nested-divs -- An element with a meaning of its own may not be given that of a grid's parts. */
import type { DragEvent } from 'react'
import type { Grouping, Track } from '../../contexts'
import { setDragPayload } from '../../utils/dnd'
import type { GroupBlock } from '../../utils/grouping'
import { AlbumArt } from '../atomic/AlbumArt'
import { Icon } from '../atomic/Icon'
import { Breadcrumbs } from './Breadcrumbs'


interface TrackGroupHeadingProps {
  readonly group:     GroupBlock
  readonly grouping:  Exclude<Grouping, 'none'>
  readonly collapsed: boolean
  readonly roots:     readonly string[]

  /** It spans the whole table, and says so. */
  readonly columnCount: number

  /** `all` when the user held Alt: do to every group what is done to this one. */
  readonly onToggle:   (key: string, all: boolean) => void
  readonly onNavigate: (path: string | null) => void
  readonly onPlay:     (tracks: readonly Track[]) => void
}

/**
 * The line above a group's rows.
 *
 * It is the group's handle: dragging it onto a playlist adds the whole bucket.
 * What travels is the bucket's *key* rather than its tracks, so the drop
 * resolves against the library as it stands at that moment.
 *
 * The three grouping modes differ in what they put here. An album leads with
 * its cover, which plays it; a folder shows a clickable trail, so the place it
 * names stays navigable; an artist is just a name.
 */
export function TrackGroupHeading ({
  group, grouping, collapsed, roots, columnCount, onToggle, onNavigate, onPlay,
}: TrackGroupHeadingProps) {
  const [ first ] = group.tracks

  const startDrag = (event: DragEvent) => {
    event.stopPropagation()
    setDragPayload(event.dataTransfer, { kind: 'group', grouping, key: group.key, label: group.label })
  }

  return <div className='track-group-heading' draggable role='row' onDragStart={ startDrag }>
    <div aria-colspan={ columnCount } role='gridcell'>
      <button
        className='group-toggle'
        aria-expanded={ !collapsed }
        aria-label={ `${collapsed ? 'Expand' : 'Collapse'} ${group.label}` }
        type='button'
        onClick={ event =>
          onToggle(group.key, event.altKey) }>
        <Icon name='chevron-right' />
      </button>

      {grouping === 'album' && first &&
      <button
        className='album-art-play'
        aria-label={ `Play ${group.label}` }
        type='button'
        onClick={ () =>
          onPlay(group.tracks) }>
        <AlbumArt artId={ first.artId } color={ first.coverColor } />
        <Icon name='play' />
      </button>
      }

      {grouping === 'path'
        ? <Breadcrumbs path={ group.key } roots={ roots } headingLevel={ 2 } label='Group folder' onNavigate={ onNavigate } />
        : <h2>{group.label}</h2>
      }

      <small>{group.subtitle}</small>
    </div>
  </div>
}
