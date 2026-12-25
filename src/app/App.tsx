import { useEffect } from 'react'
import {
  AudioProvider, LibraryProvider, NowPlayingProvider, SettingsProvider, UIProvider, useAudio, useSettings,
} from './contexts'
import { Player } from './components/composite/Player'
import { Notices } from './components/composite/Notices'
import {
  useAmbientPalette, useAppearance, useAutoNowPlaying, useFileDrop, useInterfaceManners, useKeyboardShortcuts, useOpenedFiles,
  usePlainEffects, usePlaybackSession, usePlayCounts, useMiniOnTop, useThemeApply,
} from './hooks'
import { AppLayout, LibrarySidebar, OverlayHost, Titlebar } from './layout'
import { LibrarySearch } from './views/LibrarySearch'
import { LibraryView } from './views/LibraryView'


/** Everything about how the app looks that lives outside React's tree. */
function useDocumentAppearance (): void {
  const {
    resolvedTheme, customTheme, uiFont, monoFont, fontScale, accent, accentSource,
    ambientStrength, uiDensity, cornerStyle,
  }                   = useSettings()
  const { isPlaying } = useAudio()

  // The palette is *returned* rather than written straight to `--accent`:
  // `useAppearance` is the single writer of that property, so the artwork feeds
  // it as a value instead of racing it on the same element.
  const artPalette = useAmbientPalette()

  useThemeApply(resolvedTheme, resolvedTheme === 'custom' ? customTheme : null)
  useAppearance({
    theme: resolvedTheme,
    uiFont,
    monoFont,
    fontScale,
    accent,
    accentSource,
    ambientStrength,
    uiDensity,
    cornerStyle,
    artPalette,
  })

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Marks `body`, which is what the ambient animation hangs off.
  useEffect(() => {
    document.body.toggleAttribute('data-playing', isPlaying)
  }, [ isPlaying ])
}

/**
 * What the app does beside being drawn.
 *
 * It renders nothing, and that is why it is a component: it listens to playback
 * and to every setting, and as part of the layout it would take the whole page
 * along each time the volume slider moved by a pixel.
 */
function AppBehaviour () {
  useKeyboardShortcuts()
  useAutoNowPlaying()
  useFileDrop()
  useOpenedFiles()
  useInterfaceManners()
  usePlaybackSession()
  usePlayCounts()
  useMiniOnTop()
  usePlainEffects()
  useDocumentAppearance()

  return null
}

export function App () {
  return <SettingsProvider>
    <UIProvider>
      <LibraryProvider>
        <AudioProvider>
          <NowPlayingProvider>
            <AppBehaviour />

            <AppLayout
              titlebar={
                <Titlebar>
                  <LibrarySearch />
                </Titlebar>
              }
              sidebar={ <LibrarySidebar /> }
              main={ <LibraryView /> }
              player={ <Player /> }
              overlays={ <>
                <OverlayHost />
                <Notices />
              </> } />
          </NowPlayingProvider>
        </AudioProvider>
      </LibraryProvider>
    </UIProvider>
  </SettingsProvider>
}
