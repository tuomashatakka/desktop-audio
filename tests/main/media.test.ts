import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleMediaRequests, parseRange } from '../../src/main/media-protocol'
import type { WorkerClient } from '../../src/main/worker-client'


const electron = vi.hoisted(() =>
  ({ handler: null as Handler | null }))

let folder: string

type Handler = (request: Request) => Promise<Response>

vi.mock('electron', () =>
  ({ protocol: {
    handle: (_scheme: string, handler: Handler) => {
      electron.handler = handler
    },
  }}))

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-media-'))
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

async function file (name: string, content: Buffer | string): Promise<string> {
  await writeFile(path.join(folder, name), content)
  return path.join(folder, name)
}

describe('parseRange', () => {
  it.each([
    [ null, null ],
    [ 'bytes=-', null ],
    [ 'bytes=0-', { start: 0, end: 99 }],
    [ 'bytes=10-19', { start: 10, end: 19 }],
    [ 'bytes=90-500', { start: 90, end: 99 }],
    [ 'bytes=-10', { start: 90, end: 99 }],
    [ 'bytes=100-', undefined ],
    [ 'bytes=20-10', undefined ],
  ])('%s of 100 bytes', (header, range) => {
    expect(parseRange(header, 100)).toEqual(range)
  })
})

describe('media://', () => {
  const readArtwork = vi.fn(async (artId: string) =>
    artId === 'known' ? { mime: 'image/png', data: Uint8Array.from([ 1, 2 ]) } : null)

  /** Has a WAV of five bytes for one file, and nothing for any other. */
  const call = vi.fn(async (type: string, payload: unknown) => {
    if (type === 'open')
      return String(payload).endsWith('lossless.m4a') ? { id: 7, size: 5 } : null

    const { position, length } = payload as { position: number; length: number }
    return type === 'read' ? Uint8Array.from([ 1, 2, 3, 4, 5 ]).subarray(position, position + length) : undefined
  })
  const wav = { call } as unknown as WorkerClient

  const request = (url: string, range?: string) => {
    handleMediaRequests({ readArtwork, wav })
    return (electron.handler as Handler)(new Request(url, range ? { headers: { range }} : {}))
  }

  const track = (filePath: string, range?: string) =>
    request(`media://track/${encodeURIComponent(filePath)}`, range)

  it('serves a whole file, whatever is in its name', async () => {
    // Windows has no question marks in names.
    const name     = process.platform === 'win32' ? '100% #1; é.mp3' : '100% #1? é.mp3'
    const response = await track(await file(name, 'abcdefghij'))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.text()).toBe('abcdefghij')
  })

  it('serves the part it is asked for', async () => {
    const response = await track(await file('a.mp3', 'abcdefghij'), 'bytes=2-4')

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(await response.text()).toBe('cde')
  })

  it('turns down what it should', async () => {
    expect((await track(await file('a.mp3', 'abc'), 'bytes=9-')).status).toBe(416)
    expect((await track(await file('secrets.txt', 'abc'))).status).toBe(403)
    expect((await track(path.join(folder, 'missing.mp3'))).status).toBe(404)
  })

  it('serves what has to be decoded from the worker that does, and lets go of it after', async () => {
    const url      = `media://track/${encodeURIComponent(await file('lossless.m4a', 'as it is'))}`
    const response = await request(url, 'bytes=1-3')

    expect(response.headers.get('content-type')).toBe('audio/wav')
    expect(response.headers.get('content-range')).toBe('bytes 1-3/5')
    expect([ ...await response.bytes() ]).toEqual([ 2, 3, 4 ])
    expect(call).toHaveBeenLastCalledWith('close', 7)
  })

  it('lets go of it as well when it cannot be read any further', async () => {
    call.mockResolvedValueOnce({ id: 7, size: 5 }).mockRejectedValueOnce(new Error('the drive has gone'))

    const response = await request(`media://track/${encodeURIComponent(await file('lossless.m4a', 'as it is'))}`)

    await expect(response.bytes()).rejects.toThrow()
    expect(call).toHaveBeenLastCalledWith('close', 7)
  })

  it('serves a file of the same kind that needs no decoding as it is', async () => {
    const response = await request(`media://track/${encodeURIComponent(await file('plain.m4a', 'as it is'))}`)

    expect(response.headers.get('content-type')).toBe('audio/mp4')
    expect(await response.text()).toBe('as it is')
  })

  it('serves covers by their hash, forever', async () => {
    const response = await request('media://artwork/known')

    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect((await request('media://artwork/unknown')).status).toBe(404)
  })
})
