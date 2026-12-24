import { useEffect, useRef } from 'react'


/**
 * Calls `draw` once per frame, for something that is written through a ref
 * because React has no business re-rendering it sixty times a second.
 *
 * The first call is synchronous. `requestAnimationFrame` is suspended while the
 * window is hidden or occluded, and a panel that only drew from the loop would
 * open empty and stay that way until the window came forward.
 *
 * @param active Off, nothing runs at all.
 * @param draw   Return `false` to rest: nothing more happens until `wake`
 *   changes. A picture that has stopped moving should not keep a core awake.
 */
export function useFrameLoop (active: boolean, draw: (now: number) => boolean | void, wake?: unknown): void {
  const latest   = useRef(draw)
  latest.current = draw

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Owns a `requestAnimationFrame` loop, which is the point of it.
  useEffect(() => {
    if (!active)
      return

    let frame = 0

    const step = (now: number) => {
      if (latest.current(now) !== false)
        frame = requestAnimationFrame(step)
    }

    step(performance.now())

    return () =>
      cancelAnimationFrame(frame)
  }, [ active, wake ])
}
