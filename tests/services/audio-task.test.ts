import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudioTask } from '../../src/app/workers/audio-task'


const run = vi.hoisted(() =>
  vi.fn())

const URL = 'media://track/song'

const plane = Float32Array.of(1, 2, 3)

const task = createAudioTask(vi.fn())

vi.mock('../../src/app/workers/task', () =>
  ({ createTaskClient: () =>
    run }))

const refusal = (name: string) =>
  Object.assign(new Error('no'), { name })

const answer = (contentLength: number) => {
  const response = new Response(new Uint8Array(4), { headers: { 'Content-Length': String(contentLength) }})
  vi.stubGlobal('fetch', vi.fn(async () =>
    response))
}

beforeEach(() => {
  run.mockReset()
  answer(4)
  vi.stubGlobal('OfflineAudioContext', class {
    decodeAudioData = async () =>
      ({ sampleRate:       48_000,
        numberOfChannels: 1,
        getChannelData:   () =>
          plane })
  })
})

describe('createAudioTask', () => {
  it('leaves it to the worker whenever that can', async () => {
    run.mockResolvedValue('done')

    expect(await task({ url: URL })).toBe('done')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('decodes what the worker cannot, and hands it the samples', async () => {
    run.mockRejectedValueOnce(refusal('NotSupportedError')).mockResolvedValue('done')

    expect(await task({ url: URL })).toBe('done')
    expect(run).toHaveBeenLastCalledWith(
      { url: URL, decoded: { sampleRate: 48_000, planes: [ plane ]}},
      { transfer: [ plane.buffer ]}
    )
  })

  it('does not try again after any other failure', async () => {
    run.mockRejectedValue(refusal('Error'))

    await expect(task({ url: URL })).rejects.toThrow('no')
    expect(run).toHaveBeenCalledOnce()
  })

  it('does not hold a very large file in memory for it', async () => {
    answer(1024 ** 3)
    run.mockRejectedValue(refusal('NotSupportedError'))

    await expect(task({ url: URL })).rejects.toThrow('no')
    expect(run).toHaveBeenCalledOnce()
  })
})
