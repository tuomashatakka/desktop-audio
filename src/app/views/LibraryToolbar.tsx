import { useMemo } from 'react'
import { useAudio, useLibrary, useSettings, useUI } from '../contexts'
import type { Density, Grouping, Track } from '../contexts'
import { Button, SegmentedControl } from '../components/atomic'
import type { SegmentedOption } from '../components/atomic'
import { Breadcrumbs } from '../components/composite/Breadcrumbs'
import type { Crumb } from '../components/composite/Breadcrumbs'
import { formatSpan } from '../utils/time'


const DENSITIES: readonly SegmentedOption<Density>[] = [
  { value: 'compact', label: 'Compact rows', icon: 'density-compact' },
  { value: 'normal', label: 'Normal rows', icon: 'density-normal' },
  { value: 'relaxed', label: 'Relaxed rows', icon: 'density-relaxed' },
  { value: 'grid-sm', label: 'Small grid', icon: 'grid-sm' },
  { value: 'grid-lg', label: 'Large grid', icon: 'grid-lg' },
]

/** Titles for the two playback-derived lists; they have no path to show. */
const LIST_TITLES = {
  queue:   'Playback queue',
  history: 'Last played',
} as const

const GROUPINGS: readonly SegmentedOption<Grouping>[] = [
  { value: 'none', label: 'None' },
  { value: 'album', label: 'Album' },
  { value: 'artist', label: 'Artist' },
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
    selectFolder, density, setDensity, grouping, setGrouping,
  }                                         = useUI()
  const { playlists }                       = useLibrary()
  const { queue, currentTrack, clearQueue } = useAudio()
  const { libraryPaths }                    = useSettings()

  const title = selectedList
    ? LIST_TITLES[selectedList]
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

      {!title &&
        <SegmentedControl
          legend='Group tracks by'
          value={ grouping }
          options={ GROUPINGS }
          onChange={ setGrouping } />
      }

      <SegmentedControl
        legend='Collection layout'
        value={ density }
        options={ DENSITIES }
        iconOnly
        onChange={ setDensity } />
    </div>
  </header>
}
