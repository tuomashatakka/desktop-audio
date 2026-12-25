/** Shows where in the library the track is that is playing. */
import { useCallback } from 'react'
import { useAudio, useLibrary, useUI } from '../contexts'
import type { Playlist, Scope, Track } from '../contexts'
import { bucketKey } from '../utils/grouping'
import { isWithin } from '../utils/paths'


/** Whether a track is in what is showing, search aside. What a collection has is not known here. */
type IsInProps = { track: Track; playlists: readonly Playlist[] }

function isIn (scope: Scope, { track, playlists }: IsInProps): boolean {
  const { selectedList, selectedPlaylistId, selectedFolderPath, selectedGroup } = scope

  if (selectedList)
    return selectedList === 'queue'
  if (selectedPlaylistId)
    return playlists.some(({ id, tracks }) =>
      id === selectedPlaylistId && tracks.some(({ id: trackId }) =>
        trackId === track.id))
  return (!selectedFolderPath || isWithin(track.path, selectedFolderPath)) &&
    (!selectedGroup || bucketKey(track, selectedGroup.grouping) === selectedGroup.key)
}

export function useGoToPlaying (): () => void {
  const { currentTrack }                         = useAudio()
  const { playlists, setSearchQuery, trackById } = useLibrary()
  const { trail, closeOverlay, goToTrack }       = useUI()

  return useCallback(() => {
    if (!currentTrack)
      return

    closeOverlay()
    setSearchQuery('')

    // One that was opened from elsewhere is in the queue, and nowhere else.
    const isFiled   = trackById.has(currentTrack.id)
    const isShowing = isFiled && isIn(trail.here.place, { track: currentTrack, playlists })
    if (isShowing)
      goToTrack(currentTrack)
    else
      goToTrack(currentTrack, isFiled ? null : 'queue')
  }, [ currentTrack, playlists, setSearchQuery, trackById, trail, closeOverlay, goToTrack ])
}
