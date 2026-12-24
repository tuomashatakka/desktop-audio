import { useRef, useState } from 'react'


type Handlers = Readonly<Record<string, (...args: never[]) => unknown>>

/**
 * Handlers that always see the latest render, behind an object that never
 * changes.
 *
 * A memoised row is only as stable as the callbacks it is given. Handing it
 * this instead of a fistful of `useCallback`s means selecting one row
 * re-renders that row, not every row whose handler closed over the selection.
 * Only for events: calling one during render would read a ref mid-render.
 */
export function useLatestHandlers<T extends Handlers> (handlers: T): T {
  const latest   = useRef(handlers)
  latest.current = handlers

  const [ stable ] = useState(() =>
    Object.fromEntries(Object.keys(handlers).map(name =>
      [ name, (...args: never[]) =>
        latest.current[name]?.(...args) ])) as T)

  return stable
}
