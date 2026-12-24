/**
 * IndexedDB as a handful of awaitable calls.
 *
 * One connection for the page's lifetime, values stored under explicit keys.
 */

import { notify } from '../services/notices'


const DB_NAME = 'desktop-audio'

/** 3 added `texts`. */
const DB_VERSION = 3

/** What is in older ones holds no tags, art or durable ids, and is dropped. */
const OLDEST_KEPT = 2

const STORES = [ 'roots', 'tracks', 'artwork', 'waveforms', 'analysis', 'texts' ] as const

let connection: Promise<IDBDatabase> | null = null

export type StoreName = typeof STORES[number]

function settled<T> (request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () =>
      resolve(request.result)
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function openDB (): Promise<IDBDatabase> {
  const request = indexedDB.open(DB_NAME, DB_VERSION)

  request.onupgradeneeded = ({ oldVersion }) => {
    const db = request.result
    if (oldVersion < OLDEST_KEPT)
      for (const name of Array.from(db.objectStoreNames))
        db.deleteObjectStore(name)

    for (const name of STORES)
      if (!db.objectStoreNames.contains(name))
        db.createObjectStore(name)
  }

  const opened = settled(request).then(db => {
    // Make way for a newer version in another tab, and open that when it is needed.
    db.onversionchange = () => {
      db.close()
      connection = null
    }
    return db
  })

  // The other way around: that tab is the older one, and this goes on once it is closed.
  request.onblocked = () =>
    notify({ tone: 'error', message: 'Close the other tabs this app is open in, for it to go on in this one', until: opened })

  return opened
}

async function storeOf (name: StoreName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  connection ??= openDB()
  return (await connection).transaction(name, mode).objectStore(name)
}

export async function idbGet<T> (store: StoreName, key: string): Promise<T | undefined> {
  return await settled((await storeOf(store, 'readonly')).get(key)) as T | undefined
}

export async function idbGetAll<T> (store: StoreName): Promise<T[]> {
  return await settled((await storeOf(store, 'readonly')).getAll()) as T[]
}

export async function idbSet (store: StoreName, key: string, value: unknown): Promise<void> {
  await settled((await storeOf(store, 'readwrite')).put(value, key))
}

/**
 * Make one value of another, `undefined` where there is none, in a single transaction:
 * read and then written on its own, it would undo whatever was changed in between.
 */
export async function idbUpdate<T> (store: StoreName, key: string, change: (current: T | undefined) => T | undefined): Promise<void> {
  const objects = await storeOf(store, 'readwrite')
  const next    = change(await settled(objects.get(key)) as T | undefined)
  if (next !== undefined)
    await settled(objects.put(next, key))
}

/** Several deletes in one transaction. */
export async function idbDelete (store: StoreName, keys: readonly string[]): Promise<void> {
  const objects = await storeOf(store, 'readwrite')
  await Promise.all(keys.map(key =>
    settled(objects.delete(key))))
}
