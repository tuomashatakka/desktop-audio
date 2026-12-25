/** Longer than anything takes that is done under one. Whoever holds it by then is not there any more. */
const PATIENCE_MS = 30_000

const FREE = 0
const HELD = 1

/** One for the main process to make, and to give to every thread that is to take turns. */
export const createLock = (): SharedArrayBuffer =>
  new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)

/** Does something while no other thread does anything under the same lock. */
export function withLock<T> (lock: SharedArrayBuffer, work: () => T): T {
  const state = new Int32Array(lock)
  while (Atomics.compareExchange(state, 0, FREE, HELD) !== FREE)
    if (Atomics.wait(state, 0, HELD, PATIENCE_MS) === 'timed-out')
      break

  try {
    return work()
  }
  finally {
    Atomics.store(state, 0, FREE)
    Atomics.notify(state, 0, 1)
  }
}
