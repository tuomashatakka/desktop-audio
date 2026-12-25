/** Drives that go and come back at the worst of moments, by whatever name they are known. */
import { mkdir, mkdtemp, realpath, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPresence } from '../../src/workers/presence'
import type { Way } from '../../src/workers/presence'
import { plugIn, unplugAll } from '../helpers/mounts'


vi.mock('../../src/workers/drives', async importOriginal => {
  const { withMounts } = await import('../helpers/mounts')
  return withMounts(await importOriginal())
})

let base = ''

const at = (...names: readonly string[]) =>
  path.join(base, ...names)

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'desktop-audio-')))
  await Promise.all([ 'library/NAS/A', 'mnt/nas/Music' ].map(async folder =>
    await mkdir(at(folder), { recursive: true })))
})

afterEach(async () => {
  await rm(base, { recursive: true })
})

/** A walk as far as this is concerned, of a library in which a drive had been seen to begin. */
async function begin (...starts: readonly string[]) {
  const presence = await createPresence(new Map(starts.map(start =>
    [ start, true ])), [ at('library') ])
  return { ...presence,
    enter: async (dir: string, way: Way) => {
      const { dev } = await stat(dir)
      return await presence.enter(dir, { real: await realpath(dir), device: dev, entries: [ 'something' ]}, way)
    },
    device: async (dir: string) =>
      (await stat(dir)).dev }
}

describe('a drive in the library', () => {
  const NAS = () =>
    at('library', 'NAS')

  it('is there if it always is', async () => {
    await plugIn(NAS())

    const walk = await begin(NAS())
    expect(await walk.enter(NAS(), await walk.device(at('library')))).toMatchObject({ isMount: true })
    await walk.settle()
    expect(walk.away.size).toBe(0)
    expect(walk.mounts.get(NAS())).toBe(true)
    expect([ ...walk.inner ]).toEqual([ NAS() ])
  })

  it('is gone if it never is', async () => {
    const walk = await begin(NAS())
    await walk.enter(NAS(), await walk.device(at('library')))
    await walk.settle()
    expect([ ...walk.away ]).toEqual([[ NAS(), { starts: [ NAS() ], isSudden: false }]])
  })

  it.each([[ 'before', 'it is come to' ], [ 'after', 'it was read' ]])('may have gone %s %s', async when => {
    await plugIn(NAS())

    const walk = await begin(NAS())
    // What it was like at first is found out meanwhile, as what is read is.
    await vi.waitFor(async () =>
      await walk.enter(at('library'), 'root'))
    if (when === 'before')
      unplugAll()
    await walk.enter(NAS(), await walk.device(at('library')))
    unplugAll()
    await walk.settle()
    expect(walk.away.get(NAS())).toEqual({ starts: [ NAS() ], isSudden: true })
    expect(walk.mounts.get(NAS())).not.toBe(true)
    expect(walk.inner.size).toBe(0)
  })

  it('may be back before all is over', async () => {
    const walk = await begin(NAS())
    await walk.enter(NAS(), await walk.device(at('library')))
    await plugIn(NAS())
    await walk.settle()
    expect(walk.away.get(NAS())).toMatchObject({ isSudden: true })
  })
})

describe.skipIf(process.platform === 'win32')('a drive that a link leads to', () => {
  const linked = () =>
    at('library', 'linked')

  beforeEach(async () => {
    await symlink(at('mnt', 'nas', 'Music'), linked())
  })

  it('is known by where it begins, and not by the link', async () => {
    await plugIn(at('mnt', 'nas'))

    const walk = await begin()
    await walk.enter(linked(), 'link')
    await walk.settle()
    expect([ ...walk.mounts ]).toEqual([[ at('mnt', 'nas'), true ]])
  })

  it('is missed by all the names that it is known by', async () => {
    await symlink(at('library'), at('home'))

    const names = [ at('home', 'NAS'), at('library', 'NAS') ]
    const walk  = await begin(...names)
    await walk.enter(at('home', 'NAS', 'A'), 'root')
    await walk.settle()
    expect(walk.away.get(at('home', 'NAS', 'A'))).toEqual({ starts: names, isSudden: false })
  })

  // Older builds had it that a drive begins at the link itself.
  it('is there, whatever had been noted of the link', async () => {
    await plugIn(at('mnt', 'nas'))

    const walk = await begin(linked())
    await walk.enter(linked(), 'link')
    await walk.settle()
    expect(walk.away.size).toBe(0)
    expect(walk.mounts.get(linked())).toBe(false)
  })

  it('is missed if only the link had been noted', async () => {
    const walk = await begin(linked())
    await walk.enter(linked(), 'link')
    await walk.settle()
    expect(walk.away.get(linked())).toEqual({ starts: [ linked() ], isSudden: false })
  })
})
