/**
 * OverlayHost — the dialogs that sit over the library.
 *
 * Now Playing, Audio processing, Settings and the Tag Editor used to be routes,
 * which meant opening one unmounted the library and collapsed the sidebar. They
 * are modal `<dialog>`s now: the library keeps its scroll position, its
 * selection and its place on screen behind them.
 *
 * The sheets mount only while they are the active overlay; `Overlay`'s exit
 * transition keeps one painted while it leaves, so unmounting on close is not
 * the same as snapping away.
 *
 * The player is the exception: it is **always mounted**, in both places it
 * appears, and only ever shown or hidden by CSS. Its two copies are one
 * component rendering one DOM, so nothing about the now-playing view can differ
 * between them — see the module docstring on `Player`.
 */
import { useUI } from '../contexts'
import { Overlay } from '../components/atomic'
import { PlayerWithMenu } from '../components/composite/PlayerWithMenu'
import { useFullPlayer } from '../hooks/useFullPlayer'
import { DspView } from '../views/DspView'
import { SettingsView } from '../views/SettingsView'
import { TagEditorView } from '../views/TagEditorView'


/** See module docstring. */
export function OverlayHost () {
  const { overlay, closeOverlay, editingTrackIds } = useUI()
  const isFullPlayer                               = useFullPlayer()

  return <>
    {/* No `title` here, unlike the sheets below: that comes with a close button, and the
        player carries its own, grouped with the mode buttons in `.player-actions`. */}
    <Overlay
      className='player-overlay'
      open={ isFullPlayer }
      label='Now playing'
      variant='full'
      onClose={ closeOverlay }>
      <PlayerWithMenu expanded />
    </Overlay>

    <Overlay
      open={ overlay === 'dsp' }
      title='Audio processing'
      variant='sheet'
      onClose={ closeOverlay }>
      {overlay === 'dsp' && <DspView />}
    </Overlay>

    <Overlay
      open={ overlay === 'settings' }
      title='Settings'
      variant='sheet'
      onClose={ closeOverlay }>
      {overlay === 'settings' && <SettingsView />}
    </Overlay>

    <Overlay
      open={ overlay === 'tag-editor' }
      title={ editingTrackIds.length > 1 ? `Edit ${editingTrackIds.length} tracks` : 'Edit tags' }
      variant='sheet'
      onClose={ closeOverlay }>
      {overlay === 'tag-editor' && <TagEditorView />}
    </Overlay>
  </>
}
