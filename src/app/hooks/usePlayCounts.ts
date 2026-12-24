/** Notes in the library how often a track has been listened to, and when that last was. */
import { useEffect } from 'react'
import { useLibrary, usePlaybackEngine } from '../contexts'
import type { Track } from '../contexts'
import { noop } from '../utils/noop'
import { useLatestHandlers } from './useLatestHandlers'


export function usePlayCounts (): void {
  const engine                      = usePlaybackEngine()
  const { trackById, updateTracks } = useLibrary()

  const { count } = useLatestHandlers({
    count: ({ id }: Track) => {
      const track = trackById.get(id)

      // One that could not be written is not worth interrupting the music for.
      if (track)
        updateTracks([ id ], { playCount: (track.playCount ?? 0) + 1, playedAt: Date.now() }).catch(noop)
    },
  })

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to the engine, which is not React's.
  useEffect(() =>
    engine.subscribeHeard(count), [ engine, count ])
}
