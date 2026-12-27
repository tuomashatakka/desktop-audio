/**
 * The main-process half of the worker protocol — see `src/workers/rpc.ts`.
 *
 * Each worker is spawned on first use and kept. Replies are routed by the `id`
 * they echo, so any number of requests can be in flight on one listener, and a
 * worker that dies settles everything waiting on it: a promise that can neither
 * resolve nor reject is a spinner that never stops.
 */
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { WorkerReply, WorkerRequest } from '../workers/rpc'
import { log } from './log'


/** Far longer than any portion of a file takes, on any disk that still works. */
const LONGEST_SILENCE_MS = 20_000

/** How long a worker may take to stop. One whose drive does not answer never does. */
const STOP_MS = 2000

/** Worker entry points, built as `<name>.cjs` beside the main bundle. */
export type WorkerName = 'scanner-worker' | 'db-reader' | 'db-writer' | 'analysis-worker' | 'wav-worker'

type EventHandler = (event: unknown) => void

interface PendingRequest {
  readonly onEvent?: EventHandler
  readonly resolve:  (value: unknown) => void
  readonly reject:   (error: Error) => void
}

export interface WorkerClient {

  /** Ask for something; `onEvent` receives whatever is streamed before the reply. */
  readonly call: <T = void>(type: string, payload?: unknown, onEvent?: EventHandler) => Promise<T>

  /** Stop at once; whoever is still waiting is told so. Resolves with whether it has. */
  readonly terminate: () => Promise<boolean>

  /**
   * Resolves once everything asked for is done — or nothing has been heard for so long that
   * something must be stuck.
   */
  readonly settled: () => Promise<void>

  /** Ask one more thing of a worker that is running, such as to hurry up, and stop it once it has {@link settled}. */
  readonly finish: (last: string) => Promise<boolean>
}

interface WorkerClientOptions {
  readonly workerData: () => Record<string, unknown>

  /** Receives what the worker announces unprompted. */
  readonly onPush?: EventHandler
}

/** Somebody who waits for a worker to have done everything. */
interface Waiting {
  readonly settle: () => void

  /** There was a sign of it. */
  readonly hear: () => void
}

/** The failure is about the request itself, so asking again cannot help. */
class PermanentWorkerError extends Error {}

export function createWorkerClient (name: WorkerName, { workerData, onPush }: WorkerClientOptions): WorkerClient {
  const pending = new Map<number, PendingRequest>()

  /** Whoever waits for this one to have settled, which may be several. */
  const waiting = new Set<Waiting>()

  let worker: Worker | null = null
  let nextId                = 0

  const settleAll = (error: Error) => {
    worker = null

    const lost = [ ...pending.values() ]
    pending.clear()
    for (const request of lost)
      request.reject(error)
    for (const { settle } of waiting)
      settle()
  }

  const receive = (reply: WorkerReply) => {
    for (const { hear } of waiting)
      hear()
    if (reply.type === 'push') {
      onPush?.(reply.event)
      return
    }

    const request = pending.get(reply.id)
    if (reply.type === 'event') {
      request?.onEvent?.(reply.event)
      return
    }

    pending.delete(reply.id)
    if (reply.type === 'result')
      request?.resolve(reply.value)
    else
      request?.reject(reply.permanent
        ? new PermanentWorkerError(reply.message)
        : new Error(reply.message))

    if (pending.size === 0)
      for (const { settle } of waiting)
        settle()
  }

  const spawn = () => {
    const spawned = new Worker(path.join(__dirname, `${name}.cjs`), { workerData: workerData() })

    spawned.on('message', receive)
    spawned.on('error', error => {
      log.error(`${name}: ${error.stack ?? error.message}`)
      settleAll(error)
    })
    spawned.on('exit', code =>
      settleAll(new Error(`${name} exited with code ${code}`)))
    return spawned
  }

  const terminate = async () => {
    if (!worker)
      return true

    let hasStopped = false
    let patience: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      worker.terminate().then(() => {
        hasStopped = true
      }),
      new Promise(resolve => {
        patience = setTimeout(resolve, STOP_MS)
      }),
    ])
    clearTimeout(patience)

    if (!hasStopped)
      log.warn(`${name} does not stop`)
    return hasStopped
  }

  const call = async <T>(type: string, payload: unknown = null, onEvent?: EventHandler) =>
    await new Promise<T>((resolve, reject) => {
      const request: WorkerRequest = { id: nextId++, type, payload }

      pending.set(request.id, { onEvent, resolve: resolve as (value: unknown) => void, reject })
      worker ??= spawn()
      worker.postMessage(request)
    })

  const settled = async () =>
    await new Promise<void>(resolve => {
      let patience: ReturnType<typeof setTimeout> | undefined

      const one: Waiting = {
        settle: () => {
          clearTimeout(patience)
          waiting.delete(one)
          resolve()
        },
        hear: () => {
          clearTimeout(patience)
          patience = setTimeout(one.settle, LONGEST_SILENCE_MS)
        },
      }

      if (pending.size === 0) {
        resolve()
        return
      }
      waiting.add(one)
      one.hear()
    })

  return {
    call,
    terminate,
    settled,
    finish: async last => {
      if (worker)
        call(last).catch(() => {
          // It is about to be stopped either way.
        })
      await settled()
      return await terminate()
    },
  }
}
