/**
 * State that outlives the session.
 *
 * Read once, synchronously, so the first paint is already right; written back
 * whenever it changes, lazily, by `utils/storage`. The write belongs to making
 * the change rather than to an effect watching for one, and happens outside
 * React's updater, which may run twice.
 */
import { useCallback, useRef, useState } from 'react'
import { readStoredJson, storeJson } from '../utils/storage'


export type Change<T> = (current: T) => T

/**
 * @param normalize Turns whatever was stored — `null` for nothing — into a
 *   usable value. Stored data can be from an older build, or hand-edited.
 * @returns The value, and a stable function that applies a change to it.
 *   Changes build on each other even within one tick.
 */
export function useStoredState<T> (
  key: string,
  normalize: (stored: unknown) => T
): readonly [ T, (change: Change<T>) => void ] {
  const [ value, setValue ] = useState(() =>
    normalize(readStoredJson(key)))
  const latest = useRef(value)

  const update = useCallback((change: Change<T>) => {
    const next = change(latest.current)
    if (Object.is(next, latest.current))
      return

    latest.current = next
    storeJson(key, next)
    setValue(next)
  }, [ key ])

  return [ value, update ]
}
