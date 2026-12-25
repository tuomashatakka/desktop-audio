/**
 * The sidebar of a window that has no room for it beside the library.
 *
 * It comes in over the library then, and only for as long as something is looked for in it.
 * So whether it is open is not what was chosen for a wide window: that is as it was once
 * there is room again.
 */
import { useEffect, useState } from 'react'
import { isAsking, listenAll } from '../utils/events'
import { useMediaQuery } from './useMediaQuery'


/** Narrower than this it is a drawer. `[data-sidebar-drawer]` is how the stylesheet knows. */
const NO_ROOM = '(width <= 520px)'

export function useDrawer () {
  const isDrawer              = useMediaQuery(NO_ROOM)
  const [ isOpen, setIsOpen ] = useState(false)

  if (isOpen && !isDrawer)
    setIsOpen(false)

  return { isDrawer, isOpen, setIsOpen }
}

/** Closes an open drawer for a click beside it, and for Escape. */
export function useDrawerDismissal (isOpen: boolean, close: () => void): void {
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds listeners on `window`, and moves the focus out of what cannot have it any more.
  useEffect(() => {
    if (!isOpen)
      return

    const dismissal = listenAll(window, {
      click: ({ target }) => {
        if ((target as Element).closest('.app-content'))
          close()
      },
      keydown: event => {
        if ((event as KeyboardEvent).key === 'Escape' && !event.defaultPrevented && !isAsking())
          close()
      },
    })

    return () => {
      dismissal.dispose()
      if (document.activeElement?.closest('.app-sidebar'))
        document.querySelector<HTMLElement>('.menu-toggle')?.focus()
    }
  }, [ isOpen, close ])
}
