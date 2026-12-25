/* eslint-disable react-strict/no-style-prop -- The panel is positioned at a
   pointer coordinate supplied at call time; there is no class for "here". */

import { use, useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { listen } from '../../utils/events'
import { SurfaceContext } from './surface'


/** Closest a panel opened at the pointer may sit to the window's edge. */
const EDGE_GAP_PX = 8

export interface PopoverPoint {
  readonly x: number
  readonly y: number
}

interface PopoverProps {
  readonly open:       boolean
  readonly onClose:    () => void
  readonly children:   ReactNode
  readonly anchor?:    HTMLElement | null
  readonly point?:     PopoverPoint | null
  readonly id?:        string
  readonly placement?: 'top' | 'bottom'
}

/**
 * Pull a panel opened at the pointer back inside the window. Its size is only
 * known once it is showing, and changes when a menu swaps in a longer list.
 */
function keepOnScreen (panel: HTMLElement, { x, y }: PopoverPoint): void {
  const clamp = (position: number, size: number, limit: number) =>
    Math.max(EDGE_GAP_PX, Math.min(position, limit - size - EDGE_GAP_PX))

  panel.style.left = `${clamp(x, panel.offsetWidth, window.innerWidth)}px`
  panel.style.top  = `${clamp(y, panel.offsetHeight, window.innerHeight)}px`
}

export function Popover ({ open, anchor = null, point = null, onClose, children, id, placement = 'bottom' }: PopoverProps) {
  const surface     = use(SurfaceContext)
  const panelRef    = useRef<HTMLDivElement>(null)
  const generatedId = useId()
  const popoverId   = id || generatedId
  const anchorName  = `--popover-${generatedId.replace(/[^a-z0-9_-]/gi, '')}`

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || !anchor)
      return

    anchor.style.setProperty('anchor-name', anchorName)
    panel.style.setProperty('position-anchor', anchorName)
    return () => {
      if (anchor.style.getPropertyValue('anchor-name') === anchorName)
        anchor.style.removeProperty('anchor-name')
    }
  }, [ anchor, anchorName ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Calls `showPopover()`/`hidePopover()` on the native popover; there is no declarative form of either.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel)
      return

    const wanted  = open && Boolean(anchor || point)
    const visible = panel.matches(':popover-open')

    if (wanted && !visible)
      panel.showPopover()
    else if (!wanted && visible)
      panel.hidePopover()

    if (!wanted || !point)
      return

    keepOnScreen(panel, point)
    if (typeof ResizeObserver !== 'function')
      return

    const observer = new ResizeObserver(() =>
      keepOnScreen(panel, point))
    observer.observe(panel)
    return () =>
      observer.disconnect()
  }, [ open, anchor, point ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to the element's `toggle` event, which is how a light dismiss reaches `onClose`.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel)
      return

    const toggle = listen(panel, 'toggle', event => {
      if ((event as ToggleEvent).newState === 'closed')
        onClose()
    })
    return () =>
      toggle.dispose()
  }, [ onClose ])

  return createPortal(
    <div
      ref={ panelRef }
      className={ `popover-panel placement-${placement} ${point ? 'at-point' : ''}`.trim() }
      style={ point ? { left: point.x, top: point.y } as CSSProperties : undefined }
      id={ popoverId }
      popover='auto'>
      {children}
    </div>,
    surface ?? document.body
  )
}
