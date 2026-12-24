import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'


/** Width available inside `element`'s padding, before the first paint and after every resize. */
export function useElementWidth (element: RefObject<HTMLElement | null>): number {
  const [ width, setWidth ] = useState(0)

  useLayoutEffect(() => {
    const target = element.current
    if (!target)
      return

    const { paddingLeft, paddingRight } = getComputedStyle(target)
    setWidth(target.clientWidth - (Number.parseFloat(paddingLeft) || 0) - (Number.parseFloat(paddingRight) || 0))

    const observer = new ResizeObserver(([ entry ]) => {
      if (entry)
        setWidth(entry.contentRect.width)
    })

    observer.observe(target)
    return () =>
      observer.disconnect()
  }, [ element ])

  return width
}
