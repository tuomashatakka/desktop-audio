/**
 * Text of any length under a key, for what grows with the library.
 *
 * `localStorage` has room for about five million characters, and is loaded whole before
 * the first of them can be read, which is before the first frame. What is long goes into
 * IndexedDB instead. What is short does not: only `localStorage` is certain to have it
 * when the window closes the moment after.
 */
import { idbGet, idbSet } from '../data/idb'
import { noop } from './noop'
import { readStored, store } from './storage'


/** In characters: a couple of thousand paths. */
const LONGEST_SHORT = 200_000

/** Stands in `localStorage` for a text that is in the database. */
const ELSEWHERE = '\u0001in the database'

/** Written when the browser is next idle, like everything `store` is asked to. */
export function storeLong (key: string, produce: () => string): void {
  store(key, () => {
    const text = produce()
    if (text.length <= LONGEST_SHORT)
      return text

    idbSet('texts', key, text).catch(noop)
    return ELSEWHERE
  })
}

export async function readLong (key: string): Promise<string | null> {
  const text = readStored(key)
  if (text === ELSEWHERE)
    return await idbGet<string>('texts', key).catch(noop) ?? null

  // From before there was a place for it.
  if (text !== null && text.length > LONGEST_SHORT)
    storeLong(key, () =>
      text)
  return text
}
