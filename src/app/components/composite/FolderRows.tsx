/* eslint-disable react-strict/no-nested-divs -- An element with a meaning of its own may not be given that of a grid's parts. */
/* eslint-disable react-strict/no-style-prop -- Room for the rows that are not there is geometry computed at run time. */
import { useRef } from 'react'
import type { RefObject } from 'react'
import { useWindowedRows } from '../../hooks/useWindowedRows'
import type { FolderRow } from '../../services/folderTree'
import { setDragPayload } from '../../utils/dnd'
import { Icon } from '../atomic/Icon'


interface FolderRowsProps {
  readonly folders:      readonly FolderRow[] | undefined
  readonly selectedPath: string | null

  /** They span the whole table, and say so. */
  readonly columnCount: number

  /** What the rows scroll in. */
  readonly scroller: RefObject<HTMLElement | null>
  readonly onSelect: (path: string) => void
  readonly onOpen:   (path: string) => void
}

/**
 * The current location's immediate subfolders, above the tracks.
 *
 * They follow the same two-gesture rule as the track rows — click selects,
 * double click opens — and are drag sources, so a folder can be dropped on a
 * playlist without first being browsed into. A folder row spans the table's full
 * width, because none of the track columns describe a folder.
 */
export function FolderRows ({ folders, selectedPath, columnCount, scroller, onSelect, onOpen }: FolderRowsProps) {
  const listRef               = useRef<HTMLDivElement>(null)
  const { start, end, style } = useWindowedRows(scroller, listRef, folders?.length ?? 0)

  if (!folders || folders.length === 0)
    return null

  return <div ref={ listRef } className='folder-rows' style={ style } aria-label='Folders' role='rowgroup'>
    {folders.slice(start, end).map(folder =>
      <div key={ folder.path } role='row'>
        <div aria-colspan={ columnCount } role='gridcell'>
          <button
            className='folder-entry'
            data-selected={ selectedPath === folder.path || undefined }
            draggable
            type='button'
            onClick={ () =>
              onSelect(folder.path) }
            onDoubleClick={ () =>
              onOpen(folder.path) }
            onKeyDown={ event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(folder.path)
              }
            } }
            onDragStart={ event =>
              setDragPayload(event.dataTransfer, {
                kind:  'folder',
                path:  folder.path,
                label: folder.name,
              }) }>
            <Icon name='folder' />
            <span className='folder-entry-name'>{folder.name}</span>

            <small>
              {folder.trackCount}
              {folder.trackCount === 1 ? ' track' : ' tracks'}
            </small>
          </button>
        </div>
      </div>
    )}
  </div>
}
