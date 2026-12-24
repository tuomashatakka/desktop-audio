/** A decoder's heap is worth keeping between two tracks, not for an afternoon. */
const IDLE_MS = 30_000

/**
 * Web Workers as async functions.
 *
 * A worker module calls {@link serveTask} with the one thing it does; the page
 * holds a {@link TaskClient} and calls it. Progress, failure and cancellation
 * cross the boundary the same way for every worker, so neither end hand-rolls a
 * message protocol.
 */

/** Page → worker. */
type TaskRequest<Input> =
  | { readonly type: 'start'; readonly id: number; readonly input: Input } |
  { readonly type: 'abort'; readonly id: number }

/** Worker → page. */
type TaskReply<Output, Progress> =
  | { readonly type: 'progress'; readonly id: number; readonly progress: Progress } |
  { readonly type: 'result'; readonly id: number; readonly output: Output } |
  { readonly type: 'error'; readonly id: number; readonly name: string; readonly message: string }

export interface TaskContext<Progress> {
  readonly signal:   AbortSignal
  readonly progress: (progress: Progress) => void
}

export interface TaskOptions<Progress> {
  readonly signal?:     AbortSignal
  readonly onProgress?: (progress: Progress) => void

  /** Buffers of the input to hand over instead of copying. */
  readonly transfer?: Transferable[]
}

export type TaskClient<Input, Output, Progress = never> =
  (input: Input, options?: TaskOptions<Progress>) => Promise<Output>

/** The slice of the worker global scope this needs, without the whole lib. */
interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage (message: unknown): void
}

interface PendingTask<Output, Progress> extends TaskOptions<Progress> {
  readonly resolve: (output: Output) => void
  readonly reject:  (error: unknown) => void
}

/** Worker side: answer every request with `run`. */
export function serveTask<Input, Output, Progress = never> (
  run: (input: Input, context: TaskContext<Progress>) => Promise<Output>
): void {
  const scope   = globalThis as unknown as WorkerScope
  const running = new Map<number, AbortController>()

  const reply = (message: TaskReply<Output, Progress>) =>
    scope.postMessage(message)

  scope.onmessage = ({ data }: MessageEvent<TaskRequest<Input>>) => {
    const { id } = data

    if (data.type === 'abort') {
      running.get(id)?.abort()
      return
    }

    const controller = new AbortController()
    running.set(id, controller)

    run(data.input, {
      signal:   controller.signal,
      progress: progress =>
        reply({ type: 'progress', id, progress }),
    })
      .then(output =>
        reply({ type: 'result', id, output }))
      .catch((error: unknown) => {
        const { name, message } = error instanceof Error ? error : new Error(String(error))
        reply({ type: 'error', id, name, message })
      })
      .finally(() =>
        running.delete(id))
  }
}

/**
 * Page side: a function that runs in the worker `spawn` creates, on first use.
 * A worker nothing has asked anything of for a while is let go.
 */
export function createTaskClient<Input, Output, Progress = never> (
  spawn: () => Worker
): TaskClient<Input, Output, Progress> {
  const pending = new Map<number, PendingTask<Output, Progress>>()

  let worker: Worker | null = null
  let nextId                = 0
  let retirement            = 0

  const retireWhenIdle = () => {
    clearTimeout(retirement)
    retirement = window.setTimeout(() => {
      if (pending.size)
        return
      worker?.terminate()
      worker = null
    }, IDLE_MS)
  }

  const receive = ({ data }: MessageEvent<TaskReply<Output, Progress>>) => {
    const task = pending.get(data.id)
    if (data.type === 'progress') {
      task?.onProgress?.(data.progress)
      return
    }

    pending.delete(data.id)
    retireWhenIdle()
    if (data.type === 'result')
      task?.resolve(data.output)
    else
      task?.reject(Object.assign(new Error(data.message), { name: data.name }))
  }

  // A worker that failed to start takes everything waiting on it with it, and
  // the next call gets a fresh one.
  const fail = (event: ErrorEvent) => {
    worker      = null

    const tasks = [ ...pending.values() ]
    pending.clear()
    for (const task of tasks)
      task.reject(new Error(event.message || 'the worker failed to start'))
  }

  const connect = () => {
    const spawned     = spawn()
    spawned.onmessage = receive
    spawned.onerror   = fail
    return spawned
  }

  return (input, options = {}) =>
    new Promise<Output>((resolve, reject) => {
      const { signal } = options
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }

      const id = nextId++
      pending.set(id, { ...options, resolve, reject })

      worker ??= connect()
      worker.postMessage({ type: 'start', id, input } satisfies TaskRequest<Input>, options.transfer ?? [])

      signal?.addEventListener('abort', () => {
        if (!pending.delete(id))
          return
        worker?.postMessage({ type: 'abort', id } satisfies TaskRequest<Input>)
        retireWhenIdle()
        reject(signal.reason)
      }, { once: true })
    })
}
