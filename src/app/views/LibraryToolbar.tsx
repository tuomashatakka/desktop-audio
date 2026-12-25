import { useId, useMemo } from 'react'
import { useAudio, useLibrary, useSettings, useUI } from '../contexts'
import type { Density, Grouping, Track } from '../contexts'
import { Button, Icon, IconButton, SegmentedControl } from '../components/atomic'
import type { SegmentedOption } from '../components/atomic'
import { Breadcrumbs } from '../components/composite/Breadcrumbs'
import type { Crumb } from '../components/composite/Breadcrumbs'
import { listLabel } from '../services/ownLists'
import { formatSpan } from '../utils/time'
import { SaveSearch } from './SaveSearch'


const DENSITIES: readonly SegmentedOption<Density>[] = [
  { value: 'compact', label: 'Compact rows', icon: 'density-compact' },
  { value: 'normal', label: 'Normal rows', icon: 'density-normal' },
  { value: 'relaxed', label: 'Relaxed rows', icon: 'density-relaxed' },
  { value: 'grid-sm', label: 'Small grid', icon: 'grid-sm' },
  { value: 'grid-lg', label: 'Large grid', icon: 'grid-lg' },
]

const GROUPINGS: readonly SegmentedOption<Grouping>[] = [
  { value: 'none', label: 'None' },
  { value: 'album', label: 'Album' },
  { value: 'artist', label: 'Artist' },
  { value: 'genre', label: 'Genre' },
  { value: 'path', label: 'Folder' },
]

interface LibraryToolbarProps {

  /** What the collection below is showing, for the count beside its title. */
  readonly tracks: readonly Track[]
}

/** `1,204 tracks · 3 d 2 h`, or how far a scan has got. */
function LibraryStatus ({ tracks }: LibraryToolbarProps) {
  const { scanning, scanned } = useLibrary()

  const total = useMemo(() =>
    tracks.reduce((sum, track) =>
      sum + track.duration, 0), [ tracks ])

  return <small className='library-status' role='status'>
    {scanning
      ? `Scanning… ${scanned > 0 ? scanned.toLocaleString() : ''}`
      : tracks.length > 0 &&
        `${tracks.length.toLocaleString()} ${tracks.length === 1 ? 'track' : 'tracks'} · ${formatSpan(total)}`}
  </small>
}

/**
 * Where you are in the library, and how it is laid out.
 *
 * It sits directly above the collection it acts on; only the search box is
 * titlebar chrome. The layout switches step aside for a list that is shown in
 * its own order, where neither of them would do anything.
 */
export function LibraryToolbar ({ tracks }: LibraryToolbarProps) {
  const {
    selectedFolderPath, selectedPlaylistId, selectedList, selectedGroup,
    selectFolder, density, setDensity, grouping, setGrouping, layoutOpen, toggleLayout,
  }                                         = useUI()
  const { playlists, searches }             = useLibrary()
  const { queue, currentTrack, clearQueue } = useAudio()
  const { libraryPaths }                    = useSettings()
  const layoutId                            = useId()

  const title = selectedList
    ? listLabel(selectedList, searches).title
    : playlists.find(playlist =>
      playlist.id === selectedPlaylistId)?.name

  // A drilled-into album or artist is not a folder, so it rides along as an
  // extra crumb rather than pretending to be part of the path.
  const trail: readonly Crumb[] = selectedGroup
    ? [{ label: selectedGroup.label, path: null }]
    : []

  const hasQueueToClear = selectedList === 'queue' && queue.length > (currentTrack ? 1 : 0)

  return <header className='library-toolbar'>
    {title
      ? <h1>{title}</h1>
      : <Breadcrumbs
        path={ selectedFolderPath }
        roots={ libraryPaths }
        trail={ trail }
        headingLevel={ 1 }
        label='Library location'
        onNavigate={ selectFolder } />
    }

    <LibraryStatus tracks={ tracks } />

    <div className='toolbar-controls'>
      {hasQueueToClear &&
        <Button type='button' variant='ghost' size='sm' onClick={ clearQueue }>Clear queue</Button>
      }

      <SaveSearch />

      <fieldset id={ layoutId } className='layout-options' aria-label='Layout' disabled={ !layoutOpen }>
        {!title &&
          <SegmentedControl
            legend='Group tracks by'
            value={ grouping }
            options={ GROUPINGS }
            off='none'
            onChange={ setGrouping } />
        }

        <SegmentedControl
          legend='Collection layout'
          value={ density }
          options={ DENSITIES }
          off='normal'
          iconOnly
          onChange={ setDensity } />
      </fieldset>

      <IconButton
        className='layout-toggle'
        aria-controls={ layoutId }
        aria-expanded={ layoutOpen }
        label={ layoutOpen ? 'Hide layout options' : 'Show layout options' }
        type='button'
        onClick={ toggleLayout }>
        <Icon name='chevron-right' />
      </IconButton>
    </div>
  </header>
}
