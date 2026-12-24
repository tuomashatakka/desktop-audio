/**
 * What some steps come to — see `utils/schedule`.
 *
 * For a small input that is worked out as part of rendering it. A large one is done in
 * slices off to the side, with the last result there was on screen until the new one is
 * ready, so that nothing about a library of fifty thousand tracks stops the page.
 */
import { startTransition, useEffect, useMemo, useState } from 'react'
import { createLatest, runInSlices, runNow, SMALL } from '../utils/schedule'
import type { Steps } from '../utils/schedule'


interface StepsOptions<Input> {

  /** Has to stay the same object for as long as it means the same. */
  readonly input: Input

  /** How many things the steps go through. */
  readonly size: number

  /**
   * Names what is asked for. When that changes, whatever is being worked on is not
   * wanted any more; when only the input does, that is more of the same, and is done
   * after what is.
   */
  readonly kind: string
}

/**
 * @param steps The same function every time.
 * @returns `null` while a large input is being worked on for the first time.
 */
export function useSteps<Input, Output> (steps: (input: Input) => Steps<Output>, { input, size, kind }: StepsOptions<Input>): Output | null {
  const isSmall           = size <= SMALL
  const [ last, setLast ] = useState<{ readonly output: Output } | null>(null)

  const [ worker ] = useState(() =>
    createLatest(async (wanted: Input, signal) =>
      await runInSlices(steps(wanted), signal), output =>
      startTransition(() =>
        setLast({ output }))))

  const now = useMemo(() =>
    isSmall ? { output: runNow(steps(input)) } : null, [ steps, isSmall, input ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Cancels time-sliced work that outlives the render it was asked for by.
  useEffect(() =>
    worker.cancel, [ worker, kind, isSmall ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Starts time-sliced work, which publishes its result when it is done.
  useEffect(() => {
    if (!isSmall)
      worker.request(input)
  }, [ worker, isSmall, input ])

  // What there was at once is the last result as much as any other: without it the next
  // one that takes a while would have nothing to stand in for it, or something older.
  if (now && last !== now)
    setLast(now)

  return (now ?? last)?.output ?? null
}
