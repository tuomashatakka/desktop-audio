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

/** The last thing asked for under each key, so that an answer to an older one can tell. */
const latest = new Map<string, symbol>()

/** Written when the browser is next idle, like everything `store` is asked to. */
export function storeLong (key: string, produce: () => string): void {
  const request = Symbol(key)
  latest.set(key, request)

  const settle = (text: string) => {
    if (latest.get(key) === request)
      store(key, () =>
        text)
  }

  store(key, () => {
    const text = produce()
    if (text.length <= LONGEST_SHORT)
      return text

    // Only once it is there is anyone sent to look for it there. Without a database it
    // is as it used to be: it may just fit.
    idbSet('texts', key, text).then(() =>
      settle(ELSEWHERE), () =>
      settle(text))
    return undefined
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
