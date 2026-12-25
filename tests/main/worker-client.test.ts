import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkerClient } from '../../src/main/worker-client'
import type { WorkerRequest } from '../../src/workers/rpc'


const threads = vi.hoisted(() =>
  ({ spawned: [] as FakeWorker[] }))

/** A worker that answers when it is told to. */
interface FakeWorker extends EventEmitter {
  readonly requests:  WorkerRequest[]
  readonly terminate: () => Promise<number>
}

vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events')

  class Worker extends Emitter {
    readonly requests: WorkerRequest[] = []
    readonly terminate = vi.fn(async () => {
      this.emit('exit', 1)
      return 1
    })

    constructor () {
      super()
      threads.spawned.push(this)
    }

    postMessage (request: WorkerRequest) {
      this.requests.push(request)
    }
  }
  return { Worker }
})

const newest = () =>
  threads.spawned.at(-1) as FakeWorker

const reply = (index: number, message: object) =>
  newest().emit('message', { id: newest().requests[index]?.id, ...message })

beforeEach(() => {
  threads.spawned.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('createWorkerClient', () => {
  it('starts the worker when first asked, and routes answers by request', async () => {
    const onEvent = vi.fn()
    const client  = createWorkerClient('db-reader', { workerData: () =>
      ({}) })
    expect(threads.spawned).toHaveLength(0)

    const first  = client.call('load', null, onEvent)
    const second = client.call('track', 'a')
    expect(threads.spawned).toHaveLength(1)

    reply(1, { type: 'result', value: 2 })
    reply(0, { type: 'event', event: 'batch' })
    reply(0, { type: 'result', value: 1 })
    expect(await Promise.all([ first, second ])).toEqual([ 1, 2 ])
    expect(onEvent).toHaveBeenCalledExactlyOnceWith('batch')
  })

  it('passes on what nobody asked for', () => {
    const onPush = vi.fn()
    const client = createWorkerClient('scanner-worker', { onPush,
      workerData: () =>
        ({}) })
    void client.call('scan')
    newest().emit('message', { type: 'push', event: 'changed' })
    expect(onPush).toHaveBeenCalledWith('changed')
  })

  it('lets nobody wait on a worker that died, and starts another', async () => {
    const client = createWorkerClient('db-writer', { workerData: () =>
      ({}) })
    const lost = client.call('update-tracks')
    newest().emit('error', new Error('boom'))
    await expect(lost).rejects.toThrow('boom')

    void client.call('update-tracks')
    expect(threads.spawned).toHaveLength(2)
  })

  it('says when everything it was asked is done', async () => {
    const client = createWorkerClient('db-writer', { workerData: () =>
      ({}) })
    const writes   = [ client.call('update-tracks', 1), client.call('update-tracks', 2) ]
    const finished = client.settled()
    let isSettled  = false
    void finished.then(() => {
      isSettled = true
    })

    reply(0, { type: 'result' })
    await writes[0]
    expect(isSettled).toBe(false)

    reply(1, { type: 'result' })
    await finished
    expect(newest().terminate).not.toHaveBeenCalled()
  })

  it('waits as long as there are signs of life, and not for ever', async () => {
    vi.useFakeTimers()

    const client = createWorkerClient('db-writer', { workerData: () =>
      ({}) })
    const stuck    = client.call('update-tracks')
    const finished = vi.fn()
    stuck.catch(() => {})
    void client.settled().then(finished)

    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(9000)
      reply(0, { type: 'event', event: 'writing' })
    }
    expect(finished).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(20_000)
    expect(finished).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  // Somebody quits, thinks better of it, and quits again, all while something long is being written.
  it('waits as long for whoever asks again, whatever becomes of the first', async () => {
    vi.useFakeTimers()

    const client = createWorkerClient('db-writer', { workerData: () =>
      ({}) })
    client.call('update-tracks').catch(() => {})

    const [ first, second ] = [ vi.fn(), vi.fn() ]
    void client.settled().then(first)
    await vi.advanceTimersByTimeAsync(5000)
    void client.settled().then(second)

    for (let i = 0; i < 100; i++) {
      await vi.advanceTimersByTimeAsync(1000)
      reply(0, { type: 'event', event: 'writing' })
    }
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()

    reply(0, { type: 'result' })
    await vi.advanceTimersByTimeAsync(0)
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('says so when a worker does not stop, and does not wait for it', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const client = createWorkerClient('scanner-worker', { workerData: () =>
      ({}) })
    expect(await client.terminate()).toBe(true)

    client.call('scan').catch(() => {})
    vi.mocked(newest().terminate).mockReturnValue(new Promise(() => {}))

    const stopped = client.terminate()
    await vi.advanceTimersByTimeAsync(3000)
    expect(await stopped).toBe(false)
    vi.useRealTimers()
  })

  it('has a last word with a worker that is running, and starts none for it', async () => {
    const client = createWorkerClient('analysis-worker', { workerData: () =>
      ({}) })
    await client.finish('stop')
    expect(threads.spawned).toHaveLength(0)

    const analysis = client.call('analyze')
    const finished = client.finish('stop')
    expect(newest().requests.map(({ type }) =>
      type)).toEqual([ 'analyze', 'stop' ])

    reply(0, { type: 'error', message: 'the app is closing' })
    reply(1, { type: 'result' })
    await expect(analysis).rejects.toThrow('closing')
    await finished
    expect(newest().terminate).toHaveBeenCalledOnce()
  })
})
