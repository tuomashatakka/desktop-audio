import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readLong, storeLong } from '../../src/app/utils/longStorage'
import { flushStorage } from '../../src/app/utils/storage'


const KEY = 'some-key'

const LONG = 'x'.repeat(1_000_000)

const database = vi.hoisted(() =>
  new Map<string, unknown>())

/** What a write to the database waits for. */
const gate = vi.hoisted(() =>
  ({ open: Promise.resolve() as Promise<void> }))

vi.mock('../../src/app/data/idb', () =>
  ({
    idbGet: async (store: string, key: string) =>
      database.get(`${store}/${key}`),
    idbSet: async (store: string, key: string, value: unknown) => {
      await gate.open
      database.set(`${store}/${key}`, value)
    },
  }))

const settle = async () => {
  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })
  flushStorage()
}

const write = async (text: string) => {
  storeLong(KEY, () =>
    text)
  flushStorage()
  await settle()
}

beforeEach(() => {
  gate.open = Promise.resolve()
  database.clear()
  localStorage.clear()
})

describe('longStorage', () => {
  it('has nothing to say about what was never stored', async () => {
    expect(await readLong(KEY)).toBeNull()
  })

  it('keeps what is short where it is safe at once', async () => {
    await write('a few words')
    expect(localStorage.getItem(KEY)).toBe('a few words')
    expect(await readLong(KEY)).toBe('a few words')
    expect(database.size).toBe(0)
  })

  it('keeps what is long out of the way, and finds either again', async () => {
    await write(LONG)
    expect(localStorage.getItem(KEY)!.length).toBeLessThan(100)
    expect(await readLong(KEY)).toBe(LONG)

    await write('short again')
    expect(await readLong(KEY)).toBe('short again')
  })

  it('moves what an older version left in the way', async () => {
    localStorage.setItem(KEY, LONG)
    expect(await readLong(KEY)).toBe(LONG)

    flushStorage()
    await settle()
    expect(localStorage.getItem(KEY)!.length).toBeLessThan(100)
    expect(await readLong(KEY)).toBe(LONG)
  })

  it('sends nobody to the database for what is not there yet', async () => {
    await write('the old one')

    let open  = () => {}
    gate.open = new Promise(resolve => {
      open = resolve
    })
    await write(LONG)
    expect(await readLong(KEY)).toBe('the old one')

    open()
    await settle()
    expect(await readLong(KEY)).toBe(LONG)
  })

  it('does not let a slow write undo a newer one', async () => {
    let open  = () => {}
    gate.open = new Promise(resolve => {
      open = resolve
    })
    await write(LONG)
    await write('newer')
    open()
    await settle()
    expect(await readLong(KEY)).toBe('newer')
  })

  it('makes do without a database', async () => {
    gate.open = Promise.reject(new Error('private window'))
    await write(LONG)
    expect(await readLong(KEY)).toBe(LONG)
    expect(database.size).toBe(0)
  })
})
