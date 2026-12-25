import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mayNeedWav, openAsWav } from '../../src/shared/as-wav'
import type { RandomAccess } from '../../src/shared/as-wav'
import { makeAiff, toneWav } from '../helpers/audioFiles'
import { fixturePath, openFixture, randomAccessTo } from '../helpers/randomAccess'
import { loadWorker } from '../helpers/loadWorker'


const HEADER_SIZE = 44

const SAMPLES = Array.from({ length: 50 }, (_, i) =>
  i * 1000 - 25_000)

/** The samples in each, by SHA-256, as another decoder has them. */
const RECORDINGS = [
  { name: 'alac.m4a', what: '16 bits, mono', format: [ 1, 16_000, 16 ], hash: 'dad68e14c8abf4c1400a1eed113643124ef81bf6c08df5cdcbf6c3fccf37182d' },
  { name: 'alac-24.m4a', what: '24 bits, stereo', format: [ 2, 32_000, 24 ], hash: 'b70cfe043fc56148df0ae7b146761af086166c972ad22f813e8c1171d9ea71a8' },
] as const

/** All of it, a piece at a time. */
async function readWhole (wav: RandomAccess, piece = 10_000): Promise<Buffer> {
  const pieces: Uint8Array[] = []
  for (let position = 0; position < wav.size; position += pieces.at(-1)!.length)
    pieces.push(await wav.read(position, piece))
  return Buffer.concat(pieces)
}

const formatOf = (wav: Buffer) =>
  [ wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34) ]

const hashOf = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes)
    .digest('hex')

async function openAiff (samples: readonly number[] = SAMPLES): Promise<RandomAccess> {
  return (await openAsWav('a.aif', randomAccessTo(makeAiff(samples))))!
}

describe('what may need it', () => {
  it.each([
    [ '/a/B.AIF', true ],
    [ '/a/b.aiff', true ],
    [ '/a/b.m4a', true ],
    [ '/aiff/b.wav', false ],
    [ '/a/b.mp3', false ],
  ])('%s: %s', (name, expected) => {
    expect(mayNeedWav(name)).toBe(expected)
  })

  it('makes nothing of a file that says it has no channels', async () => {
    const aiff = makeAiff(SAMPLES)
    aiff.writeUInt16BE(0, 20)
    expect(await openAsWav('a.aif', randomAccessTo(aiff))).toBeNull()
  })

  it('leaves AAC alone, which has the same extension as Apple Lossless', async () => {
    expect(await openAsWav('aac.m4a', await openFixture('aac.m4a'))).toBeNull()
  })

  it.each([ 'a.aif', 'a.m4a' ])('has nothing to say about a %s that is not one', async name => {
    expect(await openAsWav(name, randomAccessTo(Buffer.from('nope, not one')))).toBeNull()
  })
})

describe('AIFF', () => {
  it('has a WAV header and the same samples, the other way round', async () => {
    const source = await openAiff()
    const wav    = await readWhole(source)

    expect(source.size).toBe(HEADER_SIZE + SAMPLES.length * 2)
    expect(wav).toHaveLength(source.size)
    expect(wav.toString('latin1', 0, 4)).toBe('RIFF')
    expect(formatOf(wav)).toEqual([ 1, 44_100, 16 ])
    expect(wav.readUInt32LE(40)).toBe(SAMPLES.length * 2)
    expect(SAMPLES.map((_, i) =>
      wav.readInt16LE(HEADER_SIZE + i * 2))).toEqual(SAMPLES)
  })

  it('reads the same bytes from the middle of a sample as from the start', async () => {
    const source = await openAiff()
    const whole  = await readWhole(source)

    expect(Buffer.from(await source.read(HEADER_SIZE + 7, 9))).toEqual(whole.subarray(HEADER_SIZE + 7, HEADER_SIZE + 16))
  })
})

describe('Apple Lossless', () => {
  it.each(RECORDINGS)('is the same to the last bit: $what', async ({ name, format, hash }) => {
    const source = (await openAsWav(name, await openFixture(name)))!
    const wav    = await readWhole(source)

    expect(wav).toHaveLength(source.size)
    expect(formatOf(wav)).toEqual(format)
    expect(hashOf(wav.subarray(HEADER_SIZE))).toBe(hash)
  })

  it('is silent where it is damaged, and carries on after', async () => {
    const intact  = await openFixture('alac.m4a')
    const damaged = await intact.read(0, intact.size)
    damaged.fill(0xff, 5000, 5400)

    const before = await readWhole((await openAsWav('alac.m4a', intact))!)
    const after  = await readWhole((await openAsWav('alac.m4a', randomAccessTo(damaged)))!)
    expect(after).toHaveLength(before.length)
    expect(after).not.toEqual(before)
    expect(after.subarray(-20_000)).toEqual(before.subarray(-20_000))
  })

  it('can be read from anywhere, in any order', async () => {
    const source = (await openAsWav('alac-24.m4a', await openFixture('alac-24.m4a')))!
    const whole  = await readWhole(source)

    for (const [ position, length ] of [[ 60_001, 13 ], [ 100, 50_000 ], [ whole.length - 5, 500 ], [ 24_575, 3 ]] as const)
      expect(Buffer.from(await source.read(position, length))).toEqual(whole.subarray(position, position + length))
    expect(await source.read(whole.length, 100)).toHaveLength(0)
  })
})

describe('the worker', () => {
  it('serves a file until it is closed, and only one that needs it', async () => {
    const { call } = await loadWorker('wav-worker', {})
    const file     = await call<{ id: number; size: number }>('open', fixturePath('alac.m4a'))

    const read = async (position: number, length: number) =>
      await call<Uint8Array>('read', { id: file.id, position, length })

    expect(Buffer.from(await read(0, 4)).toString()).toBe('RIFF')
    expect(await read(HEADER_SIZE, 1000)).toHaveLength(1000)
    // The header has to survive having been handed over once.
    expect(Buffer.from(await read(0, 4)).toString()).toBe('RIFF')

    await call('close', file.id)
    expect(await read(0, 4)).toHaveLength(0)
    expect(await call('open', fixturePath('aac.m4a'))).toBeNull()
    expect(await call('open', fixturePath('missing.m4a'))).toBeNull()
  })

  // Which is played by a shell script.
  describe.skipIf(process.platform === 'win32')('and ffmpeg', () => {
    let folder: string
    const { PATH } = process.env

    /** Stands in for the real one: puts a WAV where it is told to, and makes a note of it. */
    const install = async () => {
      await writeFile(path.join(folder, 'ffmpeg'), `#!/bin/sh\necho run >> '${folder}/runs'\nfor output; do :; done\ncp '${folder}/decoded.wav' "$output"\n`, { mode: 0o755 })
      await writeFile(path.join(folder, 'decoded.wav'), toneWav(0.1))
    }

    const runs = async () =>
      (await readFile(path.join(folder, 'runs'), 'utf8')).split('\n').length - 1

    beforeEach(async () => {
      folder           = await mkdtemp(path.join(tmpdir(), 'desktop-audio-ffmpeg-'))
      process.env.PATH = `${folder}:/bin`
      await writeFile(path.join(folder, 'song.wma'), 'as it is')
    })

    afterEach(async () => {
      process.env.PATH = PATH
      await rm(folder, { recursive: true, force: true })
    })

    it('has it decode what nothing else can, once for all who ask', async () => {
      await install()

      const { call }     = await loadWorker('wav-worker', {})
      const song         = path.join(folder, 'song.wma')
      const [ one, two ] = await Promise.all([ call<{ id: number; size: number }>('open', song), call<{ id: number; size: number }>('open', song) ])
      await call('close', one.id)

      const read = await call<Uint8Array>('read', { id: two.id, position: 0, length: two.size })
      expect(Buffer.from(read)).toEqual(toneWav(0.1))
      expect(await runs()).toBe(1)
    })

    const songs = async (count: number) =>
      await Promise.all(Array.from({ length: count }, async (_, i) => {
        const song = path.join(folder, `${i}.wma`)
        await writeFile(song, `song ${i}`)
        return song
      }))

    it('keeps what is being read, however many others are asked for meanwhile', async () => {
      await install()

      const { call }           = await loadWorker('wav-worker', {})
      const [ first, ...rest ] = await songs(10)
      const playing            = await call<{ id: number; size: number }>('open', first)
      for (const song of rest)
        await call('close', (await call<{ id: number }>('open', song)).id)

      const read = await call<Uint8Array>('read', { id: playing.id, position: 0, length: playing.size })
      expect(Buffer.from(read)).toEqual(toneWav(0.1))
      await call('close', playing.id)

      // One that was let go of long ago is simply decoded once more.
      expect(await runs()).toBe(10)
      await call('open', rest[0])
      expect(await runs()).toBe(11)
    })

    it('survives any number of files that it cannot decode', async () => {
      await writeFile(path.join(folder, 'ffmpeg'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })

      const { call } = await loadWorker('wav-worker', {})
      const opened   = await Promise.all((await songs(12)).map(async song =>
        await call('open', song)))
      expect(opened).toEqual(Array.from({ length: 12 }, () =>
        null))
    })

    it('stops with the app, and takes along what it was at', async () => {
      await writeFile(path.join(folder, 'ffmpeg'), `#!/bin/sh\nfor output; do :; done\necho "$output" > '${folder}/output'\necho half > "$output"\nexec /bin/sleep 30\n`, { mode: 0o755 })

      const { call } = await loadWorker('wav-worker', {})
      const opening  = call('open', path.join(folder, 'song.wma'))
      const output   = await vi.waitFor(async () =>
        (await readFile(path.join(folder, 'output'), 'utf8')).trim() || Promise.reject(new Error('not yet')))

      await call('stop')
      expect(await opening).toBeNull()
      await expect(readFile(output)).rejects.toThrow()
    })

    it('does without when it is not there, until it is', async () => {
      const { call } = await loadWorker('wav-worker', {})
      const song     = path.join(folder, 'song.wma')

      expect(await call('open', song)).toBeNull()
      await install()
      expect(await call('open', song)).toMatchObject({ size: toneWav(0.1).length })
    })
  })
})
