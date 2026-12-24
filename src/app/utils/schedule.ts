/**
 * Long work, cut into pieces the page can breathe between.
 *
 * The browser can only paint, scroll or answer a click between two tasks, so
 * anything that grows with the size of the library has to give the thread back
 * every few milliseconds. Such work is written once, as {@link Steps}, and whoever
 * asks for it decides: {@link runNow} for a list that is small, {@link runInSlices}
 * for one that may not be.
 */

/** Up to this many items, work takes less time than handing the thread back would. */
export const SMALL = 2000

/** How long one slice may hold the thread. Half a frame, leaving room to paint. */
const SLICE_MS = 8

/** Run length sorted in one go; small enough to stay inside a slice. */
const RUN_LENGTH = 512

/** How many items to get through between two offers to stop. */
export const STEP = 256

/** Work that can be paused at every `yield`. */
export type Steps<T> = Generator<void, T>

export interface Latest<Input> {
  readonly request: (input: Input) => void

  /** Drop the one that is running, too: its result is not wanted any more. */
  readonly cancel: () => void
}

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
async function yieldToPage (): Promise<void> {
  const { scheduler } = globalThis as { scheduler?: PrioritizedScheduler }

  await (scheduler?.yield?.() ?? new Promise<void>(resolve =>
    setTimeout(resolve, 0)))
}

export function runNow<T> (steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next()
    if (done)
      return value
  }
}

/**
 * Never holds the thread for much longer than a slice; rejects once aborted. Not even
 * the first slice is on whoever asks, which is usually a render with work of its own.
 */
export async function runInSlices<T> (steps: Steps<T>, signal?: AbortSignal): Promise<T> {
  await yieldToPage()

  let sliceEnd = performance.now() + SLICE_MS

  for (;;) {
    signal?.throwIfAborted()

    const { done, value } = steps.next()
    if (done)
      return value

    if (performance.now() >= sliceEnd) {
      await yieldToPage()
      sliceEnd = performance.now() + SLICE_MS
    }
  }
}

/** Merge `items[start, middle)` with `items[middle, end)` into `out`. */
function* mergeSteps<T> (
  items: readonly T[], out: T[],
  [ start, middle, end ]: readonly [ number, number, number ],
  compare: (a: T, b: T) => number
): Steps<void> {
  let left  = start
  let right = middle

  for (let i = start; i < end; i++) {
    const takeLeft = left < middle &&
      (right >= end || compare(items[left] as T, items[right] as T) <= 0)
    out[i] = (takeLeft ? items[left++] : items[right++]) as T

    if (i % STEP === 0)
      yield
  }
}

/** A stable merge sort; `items` is left as it was. */
export function* sortSteps<T> (items: readonly T[], compare: (a: T, b: T) => number): Steps<readonly T[]> {
  const count = items.length

  let source = [ ...items ]
  let target = [ ...items ]

  for (let start = 0; start < count; start += RUN_LENGTH) {
    const run = source.slice(start, start + RUN_LENGTH).sort(compare)
    for (const [ i, item ] of run.entries())
      source[start + i] = item
    yield
  }

  for (let width = RUN_LENGTH; width < count; width *= 2) {
    for (let start = 0; start < count; start += width * 2)
      yield* mergeSteps(source, target, [ start, Math.min(start + width, count), Math.min(start + width * 2, count) ], compare);
    [ source, target ] = [ target, source ]
  }

  return source
}

/**
 * One job at a time, and always the newest: what was asked for while one was
 * running is done after it, all but the last of it skipped.
 *
 * So a list that changes faster than it can be sorted — a big one, mid-scan — still
 * shows something newer every time, where starting over each time never would.
 */
export function createLatest<Input, Output> (
  run: (input: Input, signal: AbortSignal) => Promise<Output>,
  publish: (output: Output) => void
): Latest<Input> {
  let controller: AbortController | null       = null
  let queued: { readonly input: Input } | null = null

  const pump = async () => {
    while (queued && !controller) {
      const { input } = queued
      const current   = new AbortController()
      queued          = null
      controller      = current

      try {
        const output = await run(input, current.signal)
        if (!current.signal.aborted)
          publish(output)
      }
      catch {
        // Overtaken. A job has no other way to fail that anyone could act on.
      }
      controller = null
    }
  }

  return {
    request: (input: Input) => {
      queued = { input }
      void pump()
    },

    cancel: () => {
      queued = null
      controller?.abort()
    },
  }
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
