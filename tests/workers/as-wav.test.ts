import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { mayNeedWav, openAsWav } from '../../src/shared/as-wav'
import type { RandomAccess } from '../../src/shared/as-wav'
import { makeAiff } from '../helpers/audioFiles'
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
    await expect(call('open', fixturePath('missing.m4a'))).rejects.toThrow()
  })
})
