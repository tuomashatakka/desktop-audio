import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answering, NoAnswer } from '../../src/workers/answering'


/** A drive that answers when it is told to. */
function makeDrive (folder: string) {
  const open: (() => void)[] = []
  let asked                  = 0
  const ask = () =>
    answering(folder, () => {
      const answer = ++asked
      return new Promise<number>(resolve => {
        open.push(() =>
          resolve(answer))
      })
    })
  return { ask,
    asked: () =>
      asked,
    answer: (count = open.length) => {
      for (const reply of open.splice(0, count))
        reply()
    } }
}

const settle = async () =>
  await vi.advanceTimersByTimeAsync(0)

/** What becomes of each, by name or by value. */
const outcomes = async (questions: readonly Promise<number>[]) =>
  (await Promise.allSettled(questions)).map(outcome =>
    outcome.status === 'fulfilled' ? outcome.value : outcome.reason instanceof NoAnswer)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('answering', () => {
  it('has only so many questions open at once, and all of them answered in turn', async () => {
    const { ask, asked, answer } = makeDrive('/nas')
    const questions              = Array.from({ length: 40 }, ask)
    await settle()
    expect(asked()).toBe(12)

    answer(3)
    await settle()
    expect(asked()).toBe(15)
    while (asked() < 40) {
      answer()
      await settle()
    }
    answer()
    expect(await outcomes(questions)).toEqual(Array.from({ length: 40 }, (_, i) =>
      i + 1))
  })

  it('gives up on a drive with everybody who waits for it, and on no other', async () => {
    const nas       = makeDrive('/nas')
    const local     = makeDrive('/local')
    const questions = Promise.all([ outcomes(Array.from({ length: 30 }, nas.ask)) ])
    await vi.advanceTimersByTimeAsync(29_000)

    const other     = local.ask()
    await vi.advanceTimersByTimeAsync(1000)

    expect((await questions)[0]?.every(outcome =>
      outcome === true)).toBe(true)
    expect(nas.asked()).toBe(12)
    local.answer()
    expect(await other).toBe(1)

    // Not another thread for it before it has said something.
    await expect(nas.ask()).rejects.toThrow('/nas does not answer')
    expect(nas.asked()).toBe(12)
    nas.answer()
    await settle()
  })

  it('asks again once everything that was open has been answered after all', async () => {
    const { ask, asked, answer } = makeDrive('/nas')
    const questions              = outcomes([ ask(), ask() ])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await questions).toEqual([ true, true ])

    answer(1)
    await settle()
    await expect(ask()).rejects.toThrow(NoAnswer)
    answer()
    await settle()

    const again = ask()
    await settle()
    expect(asked()).toBe(3)
    answer()
    expect(await again).toBe(3)
  })

  it('passes on what goes wrong, which is an answer', async () => {
    await expect(answering('/x', async () =>
      await Promise.reject(new Error('EACCES')))).rejects.toThrow('EACCES')
    expect(await answering('/x', async () =>
      'fine')).toBe('fine')
  })
})
