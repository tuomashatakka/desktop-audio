/**
 * IndexedDB as a handful of awaitable calls.
 *
 * One connection for the page's lifetime, values stored under explicit keys.
 */

const DB_NAME = 'desktop-audio'

/** 2 dropped the version-1 stores: they held no tags, art or durable ids. */
const DB_VERSION = 2

const STORES = [ 'roots', 'tracks', 'artwork', 'waveforms', 'analysis' ] as const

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

  request.onupgradeneeded = () => {
    const db = request.result
    for (const name of Array.from(db.objectStoreNames))
      db.deleteObjectStore(name)
    for (const name of STORES)
      db.createObjectStore(name)
  }

  return settled(request)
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

/** Several deletes in one transaction. */
export async function idbDelete (store: StoreName, keys: readonly string[]): Promise<void> {
  const objects = await storeOf(store, 'readwrite')
  await Promise.all(keys.map(key =>
    settled(objects.delete(key))))
}
