/**
 * An interface, not a document.
 *
 * Left to itself a browser offers any link, picture or selected text to be dragged
 * out of the page, and Ctrl+A selects all of it. Neither means anything here, and
 * both cost: the drag begins with everything selected being written out as HTML,
 * styles included, with the page waiting.
 */
import { useEffect } from 'react'
import { listenAll } from '../utils/events'


const FIELDS = 'input, textarea'

const elementOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target : (target as Node | null)?.parentElement ?? null

/** Unless it is a field, or one of the texts utilities.css lets one copy. */
const isUnselectable = (element: Element): boolean =>
  !element.closest(FIELDS) && getComputedStyle(element).userSelect === 'none'

export function useInterfaceManners (): void {
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds listeners on `window`, for events that are about the page as a whole.
  useEffect(() => {
    const guards = listenAll(window, {
      dragstart: event => {
        if (!elementOf(event.target)?.closest(`[draggable="true"], ${FIELDS}`))
          event.preventDefault()
      },
      // What Ctrl+A starts, it starts on the page.
      selectstart: event => {
        const element = elementOf(event.target)
        if (!element || isUnselectable(element))
          event.preventDefault()
      },
    })

    return () =>
      guards.dispose()
  }, [])
}
