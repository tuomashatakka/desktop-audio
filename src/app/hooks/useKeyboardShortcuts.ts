import { useEffect } from 'react'
import { actionForEvent } from '../../keybindings'
import type { KeybindingAction } from '../../keybindings'
import { useAudio, useLibrary, useSettings, useUI } from '../contexts'
import { RATE_STEP } from '../services/playback/engine'
import { listen } from '../utils/events'
import { useGoToPlaying } from './useGoToPlaying'
import { useHistory } from './useHistory'
import { useKeybindings } from './useKeybindings'
import { useLatestHandlers } from './useLatestHandlers'


const EDITABLE_TARGETS = [
  'input:not([type="range"], [type="checkbox"], [type="radio"])',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ')

/** Navigation and layout chords, which stay global even while typing. */
const GLOBAL_EDITABLE_ACTIONS = new Set<KeybindingAction>([
  'go-to-playing',
  'open-settings',
  'open-library',
  'open-player',
  'toggle-sidebar',
  'search',
])

/** Holding one of these down is a way of asking for more of it. */
const REPEATABLE_ACTIONS = new Set<KeybindingAction>([
  'volume-up', 'volume-down', 'seek-forward', 'seek-backward', 'slower', 'faster',
])

/** By the number a mouse event gives them. */
const SIDE_BUTTONS: Partial<Record<number, KeybindingAction>> = { 3: 'go-back', 4: 'go-forward' }

const VOLUME_STEP = 0.05
const SEEK_STEP_S = 10

function isEditableTarget (target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITABLE_TARGETS) !== null
}

/**
 * The track the keyboard is on. Read off the DOM because focus is the only
 * place that answer lives.
 */
function focusedTrackId (): string | null {
  const row = document.activeElement?.closest('[data-track-id]')
  return row?.getAttribute('data-track-id') ?? null
}

/**
 * Space presses a focused button — if the keyboard is how it was focused. A
 * button left holding focus by a click is not one the user is aiming at, and
 * Space there means play or pause like it does everywhere else.
 */
function isNativeActivationTarget (target: EventTarget | null): boolean {
  return target instanceof Element &&
    target.closest(':is(button, a[href], summary, input:is([type="checkbox"], [type="radio"])):focus-visible') !== null
}

function shouldIgnoreEvent (event: KeyboardEvent, action: KeybindingAction): boolean {
  return event.defaultPrevented ||
    event.isComposing ||
    event.repeat && !REPEATABLE_ACTIONS.has(action) ||
    isEditableTarget(event.target) && !GLOBAL_EDITABLE_ACTIONS.has(action) ||
    action === 'play-pause' && isNativeActivationTarget(event.target)
}

/** Whether there is a question over the library, which does not go on behind it. */
const isAsking = (): boolean =>
  document.querySelector('dialog[open]') !== null

function focusSearch (): void {
  document.querySelector<HTMLInputElement>('.titlebar-search input')?.select()
}

/**
 * The app's keyboard. Hardware media keys are not here: Chromium routes those
 * through `navigator.mediaSession` — see `useMediaSession`.
 */
export function useKeyboardShortcuts (): void {
  const { currentTrack, toggle, seekBy, next, previous, rate, setRate, markLoop }       = useAudio()
  const { volume, muted, setVolume, setMuted, shuffle, setShuffle }                     = useSettings()
  const { overlay, openOverlay, closeOverlay, toggleSidebar, toggleLyrics, editTracks } = useUI()
  const { goBack, goForward }                                                           = useHistory()
  const goToPlaying                                                                     = useGoToPlaying()
  const { trackById }                                                                   = useLibrary()
  const { bindings }                                                                    = useKeybindings()

  const actions = useLatestHandlers<Record<KeybindingAction, () => void>>({
    'next-track':     next,
    'previous-track': previous,
    'play-pause':     toggle,
    'seek-forward':   () =>
      seekBy(SEEK_STEP_S),
    'seek-backward': () =>
      seekBy(-SEEK_STEP_S),
    'slower': () =>
      setRate(rate - RATE_STEP),
    'faster': () =>
      setRate(rate + RATE_STEP),
    'mark-loop': markLoop,
    'volume-up': () =>
      setVolume(volume + VOLUME_STEP),
    'volume-down': () =>
      setVolume(volume - VOLUME_STEP),
    'mute': () =>
      setMuted(!muted),
    'shuffle': () =>
      setShuffle(!shuffle),
    'open-settings': () =>
      openOverlay('settings'),
    // The library is always there; "go to it" means dismissing whatever is
    // covering it. Escape does the same thing via the dialog itself.
    'open-library': closeOverlay,
    'open-player':  () =>
      openOverlay('player'),
    'toggle-lyrics': toggleLyrics,
    // Falls back to what is playing when nothing has focus.
    'edit-tags':     () => {
      const id = focusedTrackId() ?? currentTrack?.id
      if (id && trackById.has(id))
        editTracks([ id ])
    },
    'search': () => {
      closeOverlay()
      focusSearch()
    },
    'toggle-sidebar': toggleSidebar,
    // What is over the library is where one is, and closing it the way back from there.
    'go-back':        () => {
      if (overlay)
        closeOverlay()
      else if (!isAsking())
        goBack()
    },
    'go-to-playing': goToPlaying,
    'go-forward':    () => {
      if (!overlay && !isAsking())
        goForward()
    },
  })

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds a `keydown` listener on `window`.
  useEffect(() => {
    const keydown = listen(window, 'keydown', event => {
      const action = actionForEvent(bindings, event as KeyboardEvent)
      if (!action || shouldIgnoreEvent(event as KeyboardEvent, action))
        return

      event.preventDefault()
      actions[action]()
    })

    return () =>
      keydown.dispose()
  }, [ actions, bindings ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds a listener on `window`, for the two buttons some mice have at the side.
  useEffect(() => {
    const release = listen(window, 'mouseup', event => {
      const action = SIDE_BUTTONS[(event as MouseEvent).button]
      if (!action)
        return

      // The page has a history of its own, of the sections of a sheet that were looked at.
      event.preventDefault()
      actions[action]()
    })

    return () =>
      release.dispose()
  }, [ actions ])
}
