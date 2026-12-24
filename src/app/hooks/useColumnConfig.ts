import { useMemo } from 'react'
import { useStoredState } from './useStoredState'


export const DEFAULT_COLUMNS: readonly ColumnConfig[] = [
  { key: 'art', label: '', name: 'Artwork', width: '36px', visible: true, fixed: true },
  { key: 'index', label: '#', name: 'Row number', width: '40px', visible: true, fixed: true },
  { key: 'title', label: 'Title', width: '1fr', visible: true, fixed: true },
  { key: 'artist', label: 'Artist', width: '0.55fr', visible: true },
  { key: 'album', label: 'Album', width: '0.55fr', visible: true },
  { key: 'year', label: 'Year', width: '64px', visible: false },
  { key: 'genre', label: 'Genre', width: '120px', visible: false },
  { key: 'duration', label: 'Time', name: 'Duration', width: '64px', visible: true },
  { key: 'format', label: 'Format', width: '72px', visible: true },
  { key: 'size', label: 'Size', width: '80px', visible: false },
  { key: 'trackNumber', label: 'Track', name: 'Track number', width: '64px', visible: false },
  { key: 'rating', label: 'Rating', width: '96px', visible: false },
  { key: 'bpm', label: 'BPM', width: '64px', visible: false },
  { key: 'addedAt', label: 'Added', name: 'Date added', width: '104px', visible: false },
  { key: 'playCount', label: 'Plays', name: 'Times played', width: '64px', visible: false },
  { key: 'playedAt', label: 'Played', name: 'Last played', width: '104px', visible: false },
  { key: 'path', label: 'Path', width: '2fr', visible: false },
]

const STORAGE_KEY = 'desktop-audio-column-config'

/** What a column that shares the leftover width keeps when there is none left. */
const MIN_SHARED_PX: Partial<Record<ColumnKey, number>> & { readonly other: number } = { title: 120, other: 56 }

export type ColumnKey =
  | 'art' |
  'index' |
  'title' |
  'artist' |
  'album' |
  'year' |
  'genre' |
  'duration' |
  'format' |
  'size' |
  'trackNumber' |
  'rating' |
  'bpm' |
  'addedAt' |
  'playCount' |
  'playedAt' |
  'path'

/** What a column always is, whatever the user does with it. */
interface ColumnDefinition {
  readonly label: string

  /** Its name in a list of columns, for one whose heading is a symbol or blank. */
  readonly name?:  string
  readonly fixed?: boolean // cannot be hidden (title)
}

export interface ColumnConfig extends ColumnDefinition {
  readonly key:     ColumnKey
  readonly width:   string // CSS grid track value (e.g. "1fr", "0.55fr", "180px")
  readonly visible: boolean
}

export interface ColumnConfigApi {
  readonly columns:       readonly ColumnConfig[]
  readonly visible:       readonly ColumnConfig[]
  readonly gridTemplate:  string
  readonly toggleColumn:  (key: ColumnKey) => void
  readonly resizeColumn:  (key: ColumnKey, width: string) => void
  readonly reorderColumn: (fromKey: ColumnKey, toKey: ColumnKey) => void
  readonly resetColumns:  () => void
}

/**
 * A column's width in `ch` meant something different in the header than in the
 * rows, which are set in different faces — so the two drifted apart. Widths are
 * in units both agree on now, and a stored `ch` goes back to the default.
 */
function usableWidth (width: unknown): width is string {
  return typeof width === 'string' && (/^[\d.]+(?:px|fr)$/).test(width)
}

/**
 * The stored order, widths and visibility, reconciled with what exists: a
 * column added since the layout was saved still appears, at the end.
 */
function normalizeColumns (stored: unknown): readonly ColumnConfig[] {
  const saved = (Array.isArray(stored) ? stored : []) as Partial<ColumnConfig>[]

  const restored = saved.flatMap(column => {
    const fallback = DEFAULT_COLUMNS.find(candidate =>
      candidate.key === column?.key)

    return fallback
      ? [{
        ...fallback,
        visible: fallback.fixed || (column.visible ?? fallback.visible),
        width:   usableWidth(column.width) ? column.width : fallback.width,
      }]
      : []
  })

  return [ ...restored, ...DEFAULT_COLUMNS.filter(column =>
    !restored.some(({ key }) =>
      key === column.key)) ]
}

/**
 * One column of the grid template. In a narrow window the table scrolls sideways
 * before a title gives way to a file format. No spaces: a resize splits on them.
 */
const trackOf = ({ key, width }: ColumnConfig): string =>
  width.endsWith('fr') ? `minmax(${MIN_SHARED_PX[key] ?? MIN_SHARED_PX.other}px,${width})` : width

export function useColumnConfig (): ColumnConfigApi {
  const [ columns, change ] = useStoredState(STORAGE_KEY, normalizeColumns)

  return useMemo(() => {
    const visible = columns.filter(column =>
      column.visible)

    const patch = (key: ColumnKey, update: (column: ColumnConfig) => ColumnConfig) =>
      change(current =>
        current.map(column =>
          column.key === key ? update(column) : column))

    return {
      columns,
      visible,
      gridTemplate: visible.map(trackOf).join(' '),

      toggleColumn: key =>
        patch(key, column =>
          column.fixed ? column : { ...column, visible: !column.visible }),
      resizeColumn: (key, width) =>
        patch(key, column =>
          ({ ...column, width })),
      reorderColumn: (fromKey, toKey) =>
        change(current => {
          const moved = current.find(column =>
            column.key === fromKey)
          const target = current.findIndex(column =>
            column.key === toKey)
          if (!moved || target < 0 || fromKey === toKey)
            return current

          const rest = current.filter(column =>
            column !== moved)
          rest.splice(target, 0, moved)
          return rest
        }),
      resetColumns: () =>
        change(() =>
          DEFAULT_COLUMNS),
    }
  }, [ columns, change ])
}
