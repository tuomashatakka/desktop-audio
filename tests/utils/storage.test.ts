import { describe, expect, it, vi } from 'vitest'
import { flushStorage, readStored, readStoredJson, store, storeJson } from '../../src/app/utils/storage'


describe('storage', () => {
  it('writes later, once, with the newest value', () => {
    const older = vi.fn(() =>
      'older')
    store('key', older)
    store('key', () =>
      'newer')
    expect(readStored('key')).toBeNull()

    flushStorage()
    expect(readStored('key')).toBe('newer')
    expect(older).not.toHaveBeenCalled()
  })

  it('writes what is waiting when the window goes away', () => {
    storeJson('key', { a: 1 })
    window.dispatchEvent(new Event('pagehide'))
    expect(readStoredJson('key')).toEqual({ a: 1 })
  })

  it('reads nonsense as nothing', () => {
    localStorage.setItem('key', '{ not json')
    expect(readStoredJson('key')).toBeNull()
  })

  it('shrugs off a storage that refuses', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota')
    })
    storeJson('full', 1)
    storeJson('other', 2)

    expect(flushStorage).not.toThrow()
    expect(readStoredJson('other')).toBe(2)
  })
})
