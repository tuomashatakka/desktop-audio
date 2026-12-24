/**
 * A worker module run on this thread, over a pretend message port.
 *
 * What crosses the port goes through `structuredClone`, exactly as it would to a
 * real thread, so a handler that returns something unclonable fails here too.
 */
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { WorkerReply } from '../../src/workers/rpc'


export interface LoadedWorker {

  /** Resolves with the handler's value, or rejects with what it threw. */
  readonly call: <T>(type: string, payload?: unknown) => Promise<T>

  /** Everything said in answer to a request before its result. */
  readonly events: unknown[]

  /** Everything said without being asked. */
  readonly pushes: Record<string, unknown>[]
}

export async function loadWorker (
  name: 'db-reader' | 'db-writer' | 'scanner-worker' | 'analysis-worker' | 'wav-worker',
  workerData: Readonly<Record<string, unknown>>
): Promise<LoadedWorker> {
  const port                              = new EventEmitter()
  const events: unknown[]                 = []
  const pushes: Record<string, unknown>[] = []
  const waiting                           = new Map<number, (reply: Extract<WorkerReply, { id: number }>) => void>()

  const postMessage = (message: unknown) => {
    const reply = structuredClone(message) as WorkerReply

    if (reply.type === 'push')
      pushes.push(reply.event as Record<string, unknown>)
    else if (reply.type === 'event')
      events.push(reply.event)
    else
      waiting.get(reply.id)?.(reply)
  }

  vi.resetModules()
  vi.doMock('node:worker_threads', () =>
    ({ parentPort: Object.assign(port, { postMessage }), workerData }))
  await import(`../../src/workers/${name}.ts`)
  vi.doUnmock('node:worker_threads')

  let nextId = 0

  return {
    events,
    pushes,
    call: <T>(type: string, payload: unknown = null) =>
      new Promise<T>((resolve, reject) => {
        const id = nextId++
        waiting.set(id, reply => {
          if (reply.type === 'result')
            resolve(reply.value as T)
          else if (reply.type === 'error')
            reject(new Error(reply.message))
        })
        port.emit('message', { id, type, payload })
      }),
  }
}
