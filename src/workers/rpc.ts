/**
 * The worker half of the request/reply protocol every background thread speaks.
 *
 * A worker declares its handlers and nothing else. Correlating a reply with the
 * request that caused it, turning a throw into an `error` reply and streaming
 * intermediate events are the same four concerns in every worker, so they live
 * here once — `src/main/worker-client.ts` is the other half.
 */
import { parentPort } from 'node:worker_threads'
import type { Transferable } from 'node:worker_threads'
import { messageOf } from '../shared/errors'


/** What a request looks like on the wire. `id` is echoed on every reply. */
export interface WorkerRequest {
  readonly id:      number
  readonly type:    string
  readonly payload: unknown
}

/**
 * Everything a worker can say. `push` is the only one no request asked for —
 * the scanner noticing a file change on its own is the case it exists for.
 */
export type WorkerReply =
  | { readonly type: 'event'; readonly id: number; readonly event: unknown } |
  { readonly type: 'result'; readonly id: number; readonly value: unknown } |
  { readonly type: 'error'; readonly id: number; readonly message: string; readonly permanent: boolean } |
  { readonly type: 'push'; readonly event: unknown }

/** Streams one intermediate event back to whoever made the request. */
export type Emit = (event: unknown) => void

// `never` is what lets each handler name its own payload type: the map is
// keyed by request type, and the wire cannot prove the pairing either way.
type Handler = (payload: never, emit: Emit) => unknown

type OnFailure = (error: unknown) => void

/**
 * A failure that retrying cannot fix — a file no decoder can read, say. Carried
 * across the thread boundary as a flag, because an `Error` subclass does not
 * survive the structured clone.
 */
export class PermanentError extends Error {}

/** A reply whose buffers move to the main thread instead of being copied. */
export class Transfer<T> {
  constructor (
    readonly value: T,
    readonly buffers: readonly Transferable[]
  ) {}
}

function post (reply: WorkerReply, transfer: readonly Transferable[] = []): void {
  parentPort?.postMessage(reply, transfer)
}

/** Announce something nobody asked for. */
export function push (event: unknown): void {
  post({ type: 'push', event })
}

async function answer (handlers: Readonly<Record<string, Handler>>, request: WorkerRequest, onFailure: OnFailure): Promise<void> {
  const { id, type, payload } = request

  try {
    const handler = handlers[type]
    if (!handler)
      throw new Error(`unknown request '${type}'`)

    const value = await handler(payload as never, event =>
      post({ type: 'event', id, event }))

    if (value instanceof Transfer)
      post({ type: 'result', id, value: value.value }, value.buffers)
    else
      post({ type: 'result', id, value })
  }
  catch (error) {
    onFailure(error)
    post({ type: 'error', id, message: messageOf(error), permanent: error instanceof PermanentError })
  }
}

/**
 * Answer every request this thread is sent, exactly once each.
 *
 * @param onFailure Told of whatever a handler throws, beside whoever asked.
 */
export function serve (handlers: Readonly<Record<string, Handler>>, onFailure: OnFailure = () => {}): void {
  parentPort?.on('message', (request: WorkerRequest) => {
    void answer(handlers, request, onFailure)
  })
}
