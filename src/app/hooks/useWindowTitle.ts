/** Has the window named after what is playing, which is what the taskbar and Alt+Tab show. */
import { useEffect } from 'react'
import { useAudio } from '../contexts'


const APP_NAME = 'Desktop Audio'

export function useWindowTitle (): void {
  const { currentTrack, isPlaying } = useAudio()

  const playing = isPlaying && currentTrack
    ? [ currentTrack.title, currentTrack.artist, APP_NAME ].filter(Boolean).join(' – ')
    : APP_NAME

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Writes the document's title, which nothing here renders.
  useEffect(() => {
    document.title = playing
  }, [ playing ])
}
