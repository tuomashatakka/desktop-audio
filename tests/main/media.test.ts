import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAiff, openAiffAsWav } from '../../src/main/aiff'
import { handleMediaRequests, parseRange } from '../../src/main/media-protocol'
import { makeAiff } from '../helpers/audioFiles'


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

  const request = (url: string, range?: string) => {
    handleMediaRequests(readArtwork)
    return (electron.handler as Handler)(new Request(url, range ? { headers: { range }} : {}))
  }

  const track = (filePath: string, range?: string) =>
    request(`media://track/${encodeURIComponent(filePath)}`, range)

  it('serves a whole file, whatever is in its name', async () => {
    const response = await track(await file('100% #1? é.mp3', 'abcdefghij'))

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

  it('serves covers by their hash, forever', async () => {
    const response = await request('media://artwork/known')

    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect((await request('media://artwork/unknown')).status).toBe(404)
  })
})

describe('AIFF as WAV', () => {
  const samples = Array.from({ length: 50 }, (_, i) =>
    i * 1000 - 25_000)

  it('is recognised by its extension', () => {
    expect(isAiff('/a/B.AIF')).toBe(true)
    expect(isAiff('/a/b.aiff')).toBe(true)
    expect(isAiff('/aiff/b.wav')).toBe(false)
  })

  it('has a WAV header and the same samples, the other way round', async () => {
    const source = await openAiffAsWav(await file('a.aif', makeAiff(samples)))
    const header = Buffer.from(await source.read(0, 44))
    const body   = Buffer.from(await source.read(44, 1000))
    await source.close()

    expect(source.size).toBe(44 + samples.length * 2)
    expect(header.toString('latin1', 0, 4)).toBe('RIFF')
    expect(header.readUInt32LE(24)).toBe(44_100)
    expect(header.readUInt32LE(40)).toBe(samples.length * 2)
    expect(samples.map((_, i) =>
      body.readInt16LE(i * 2))).toEqual(samples)
  })

  it('reads the same bytes from the middle of a sample as from the start', async () => {
    const source = await openAiffAsWav(await file('a.aif', makeAiff(samples)))
    const whole  = Buffer.from(await source.read(44, 1000))
    const odd    = Buffer.from(await source.read(44 + 7, 9))
    await source.close()

    expect(odd).toEqual(whole.subarray(7, 16))
  })

  it('refuses something that only claims to be one', async () => {
    await expect(openAiffAsWav(await file('a.aif', 'nope'))).rejects.toThrow()
  })
})
