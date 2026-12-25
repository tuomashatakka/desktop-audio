import type { Page } from '@playwright/test'


/**
 * The controls that show and yet cannot be clicked, for something else is over them or they
 * are off the window. What only has to be scrolled to is fine.
 *
 * jsdom has no layout, so no component test can tell.
 */
export function outOfReach (page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const surface  = Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body
    const controls = Array.from(surface.querySelectorAll('button, input, select, textarea, summary'))
    const isShown  = { opacityProperty: true, visibilityProperty: true }

    const scrollerOf = (element: Element | null): Element | null =>
      !element || element.scrollHeight > element.clientHeight + 1 && (/auto|scroll/).test(getComputedStyle(element).overflowY)
        ? element
        : scrollerOf(element.parentElement)

    return controls.flatMap(control => {
      // The bar's own button is under everything else in it, and some are for the keyboard only.
      if (!control.checkVisibility(isShown) || control.closest('[inert], .player-promote') ||
        getComputedStyle(control).pointerEvents === 'none')
        return []

      const target                       = control.closest('label') ?? control
      const scroller                     = scrollerOf(target.parentElement)?.getBoundingClientRect()
      const { left, top, width, height } = target.getBoundingClientRect()

      const points = [ 0.2, 0.5, 0.8 ].map(share =>
        ({ x: left + width * share, y: top + height / 2 }))
        .filter(({ x, y }) =>
          !scroller || x > scroller.left && x < scroller.right && y > scroller.top && y < scroller.bottom)

      const isReached = points.length === 0 || points.some(({ x, y }) =>
        target.contains(document.elementFromPoint(x, y)))

      return width < 2 || isReached ? [] : [ control.ariaLabel ?? (control.textContent || control.className) ]
    })
  })
}
