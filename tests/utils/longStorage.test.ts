import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readLong, storeLong } from '../../src/app/utils/longStorage'
import { flushStorage } from '../../src/app/utils/storage'


const KEY = 'some-key'

const LONG = 'x'.repeat(1_000_000)

const database = vi.hoisted(() =>
  new Map<string, unknown>())

vi.mock('../../src/app/data/idb', () =>
  ({
    idbGet: async (store: string, key: string) =>
      database.get(`${store}/${key}`),
    idbSet: async (store: string, key: string, value: unknown) => {
      database.set(`${store}/${key}`, value)
    },
  }))

const write = (text: string) => {
  storeLong(KEY, () =>
    text)
  flushStorage()
}

beforeEach(() => {
  database.clear()
  localStorage.clear()
})

describe('longStorage', () => {
  it('has nothing to say about what was never stored', async () => {
    expect(await readLong(KEY)).toBeNull()
  })

  it('keeps what is short where it is safe at once', async () => {
    write('a few words')
    expect(localStorage.getItem(KEY)).toBe('a few words')
    expect(await readLong(KEY)).toBe('a few words')
    expect(database.size).toBe(0)
  })

  it('keeps what is long out of the way, and finds either again', async () => {
    write(LONG)
    expect(localStorage.getItem(KEY)!.length).toBeLessThan(100)
    expect(await readLong(KEY)).toBe(LONG)

    write('short again')
    expect(await readLong(KEY)).toBe('short again')
  })

  it('moves what an older version left in the way', async () => {
    localStorage.setItem(KEY, LONG)
    expect(await readLong(KEY)).toBe(LONG)

    flushStorage()
    expect(localStorage.getItem(KEY)!.length).toBeLessThan(100)
    expect(await readLong(KEY)).toBe(LONG)
  })
})
