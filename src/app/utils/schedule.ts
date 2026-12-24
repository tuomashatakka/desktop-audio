/**
 * Long work, cut into pieces the page can breathe between.
 *
 * The browser can only paint, scroll or answer a click between two tasks, so
 * anything that grows with the size of the library has to give the thread back
 * every few milliseconds. {@link sortInSlices} is a merge sort that does.
 */

/** How long one slice may hold the thread. Half a frame, leaving room to paint. */
const SLICE_MS = 8

/** Run length sorted in one go; small enough to stay inside a slice. */
const RUN_LENGTH = 512

interface PrioritizedScheduler {
  readonly yield?: () => Promise<void>
}

export interface Throttle {

  /** Run soon: at once if it has been quiet, otherwise when the interval is up. */
  readonly request: () => void

  /** Run now, cancelling whatever was waiting. */
  readonly flush:  () => void
  readonly cancel: () => void
}

/** Let the page do whatever is waiting, then carry on ahead of new work. */
export async function yieldToPage (): Promise<void> {
  const { scheduler } = globalThis as { scheduler?: PrioritizedScheduler }

  await (scheduler?.yield?.() ?? new Promise<void>(resolve =>
    setTimeout(resolve, 0)))
}

/** Call between steps; resolves at once until the current slice is used up. */
export function createPacer (budgetMs: number = SLICE_MS): () => Promise<void> | undefined {
  let sliceEnd = performance.now() + budgetMs

  return () =>
    performance.now() < sliceEnd
      ? undefined
      : yieldToPage().then(() => {
        sliceEnd = performance.now() + budgetMs
      })
}

/** Merge `items[start, middle)` with `items[middle, end)` into `out`. */
function merge<T> (
  items: readonly T[], out: T[],
  [ start, middle, end ]: readonly [ number, number, number ],
  compare: (a: T, b: T) => number
): void {
  let left  = start
  let right = middle

  for (let i = start; i < end; i++) {
    const takeLeft = left < middle &&
      (right >= end || compare(items[left] as T, items[right] as T) <= 0)
    out[i] = (takeLeft ? items[left++] : items[right++]) as T
  }
}

/** A stable sort that never holds the thread for longer than a slice. */
export async function sortInSlices<T> (
  items: readonly T[],
  compare: (a: T, b: T) => number,
  signal?: AbortSignal
): Promise<readonly T[]> {
  const pace  = createPacer()
  const count = items.length

  let source = [ ...items ]
  let target = [ ...items ]

  for (let start = 0; start < count; start += RUN_LENGTH) {
    const run = source.slice(start, start + RUN_LENGTH).sort(compare)
    for (const [ i, item ] of run.entries())
      source[start + i] = item

    await pace()
    signal?.throwIfAborted()
  }

  for (let width = RUN_LENGTH; width < count; width *= 2) {
    for (let start = 0; start < count; start += width * 2) {
      merge(source, target, [ start, Math.min(start + width, count), Math.min(start + width * 2, count) ], compare)
      await pace()
      signal?.throwIfAborted()
    }
    [ source, target ] = [ target, source ]
  }

  return source
}

/** Collapse a burst of requests into one run per `intervalMs`, first one free. */
export function createThrottle (run: () => void, intervalMs: number): Throttle {
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastRun                                     = -Infinity

  const cancel = () => {
    if (timer !== null)
      clearTimeout(timer)
    timer = null
  }

  const flush = () => {
    cancel()
    lastRun = performance.now()
    run()
  }

  return {
    request: () => {
      timer ??= setTimeout(flush, Math.max(0, lastRun + intervalMs - performance.now()))
    },
    flush,
    cancel,
  }
}
