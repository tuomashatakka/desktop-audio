import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebFsDataSource } from '../../src/app/data/WebFsDataSource'
import type { DataEvent } from '../../src/app/data/DataSource'
import type { TagRequest } from '../../src/app/workers/tags.worker'


const stores = vi.hoisted(() =>
  new Map<string, Map<string, unknown>>())

/** What a directory handle holds: files by last-modified time, folders by contents. */
interface Tree {
  [name: string]: number | Tree
}

vi.mock('../../src/app/data/idb', () => {
  const of = (name: string) => {
    if (!stores.has(name))
      stores.set(name, new Map())
    return stores.get(name) as Map<string, unknown>
  }

  return {
    idbGet: async (name: string, key: string) =>
      of(name).get(key),
    idbGetAll: async (name: string) =>
      [ ...of(name).values() ],
    idbSet: async (name: string, key: string, value: unknown) => {
      of(name).set(key, value)
    },
    idbUpdate: async (name: string, key: string, change: (current: unknown) => unknown) => {
      const next = change(of(name).get(key))
      if (next !== undefined)
        of(name).set(key, next)
    },
    idbDelete: async (name: string, keys: readonly string[]) => {
      for (const key of keys)
        of(name).delete(key)
    },
  }
})

// Tags are read in a worker; what it would say is derived from the path here.
vi.mock('../../src/app/workers/task', () =>
  ({ createTaskClient: () =>
    async ({ path }: TagRequest) =>
      ({ tags: { title: path.split('/').at(-1), artist: 'Artist', album: 'Album', lyrics: 'la la' }, picture: null }) }))

function directory (name: string, tree: Tree, permission: { state: PermissionState } = { state: 'granted' }): FileSystemDirectoryHandle {
  const fileHandle = (fileName: string, lastModified: number) =>
    ({
      kind:    'file',
      getFile: async () =>
        new File([ `${name}/${fileName} ${lastModified}` ], fileName, { lastModified }),
    })

  return {
    kind:            'directory',
    name,
    queryPermission: async () =>
      permission.state,
    requestPermission: async () => {
      permission.state = 'granted'
      return permission.state
    },
    entries: async function* () {
      for (const [ child, value ] of Object.entries(tree))
        yield [ child, typeof value === 'number' ? fileHandle(child, value) : directory(child, value) ]
    },
    getDirectoryHandle: async (child: string) =>
      directory(child, tree[child] as Tree),
    getFileHandle: async (child: string) =>
      fileHandle(child, tree[child] as number),
  } as unknown as FileSystemDirectoryHandle
}

function setUp () {
  const events: DataEvent[] = []
  const source              = new WebFsDataSource()
  source.subscribe(event =>
    events.push(event))

  return {
    source,

    /** Runs a scan to its end and returns what it changed. */
    scan: async (...roots: readonly string[]) => {
      events.length = 0
      source.scan(roots)
      await vi.waitFor(() =>
        expect(events.at(-1)?.type).toBe('scan-done'))

      const patches = events.filter(event =>
        event.type === 'patch')
      return {
        added: patches.flatMap(({ tracks }) =>
          tracks.map(({ id }) =>
            id)),
        removed: patches.flatMap(({ removed }) =>
          removed),
      }
    },
    load: async () => {
      events.length = 0
      source.load()
      await vi.waitFor(() =>
        expect(events.at(-1)?.type).toBe('hydrate-done'))
      return events.flatMap(event =>
        event.type === 'hydrate-batch' ? event.tracks : [])
    },
  }
}

const pick = (handle: FileSystemDirectoryHandle) =>
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () =>
    handle))

const refuse = (error: unknown) =>
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => {
    throw error
  }))

beforeEach(() => {
  stores.clear()
})

describe('WebFsDataSource', () => {
  describe('a cover beside the music', () => {
    const artOf = async (source: WebFsDataSource, id: string) =>
      (await source.readTrack(`Music/${id}`))?.artId

    it('is that of its folder, and for the discs of a record that of all of them', async () => {
      pick(directory('Music', {
        Album:  { 'back.jpg': 1, '1.mp3': 1, 'cover.jpg': 1 },
        Record: { 'CD1': { '1.mp3': 1 }, 'CD2': { '1.mp3': 1, 'front.png': 1 }, 'folder.jpg': 1 },
        Bare:   { '1.mp3': 1 },
      }))

      const { source, scan } = setUp()
      await source.addRoot()

      const { added }        = await scan('Music')

      expect(new Set(added)).toEqual(new Set([ 'Album', 'Record/CD1', 'Record/CD2', 'Bare' ].map(folder =>
        `Music/${folder}/1.mp3`)))

      const [ album, first, second, bare ] = await Promise.all([ 'Album', 'Record/CD1', 'Record/CD2', 'Bare' ].map(folder =>
        artOf(source, `${folder}/1.mp3`)))
      expect(new Set([ album, first, second ]).size).toBe(3)
      expect([ album, first, second ]).not.toContain(undefined)
      expect(bare).toBeUndefined()
      expect((await source.readTrack('Music/Bare/1.mp3'))?.addedAt).toBeGreaterThan(0)
    })

    it('comes, changes and goes without the music having changed', async () => {
      const tree: Tree = { 'a.mp3': 1 }
      pick(directory('Music', tree))

      const { source, scan } = setUp()
      await source.addRoot()
      await scan('Music')

      tree['cover.jpg'] = 1
      expect((await scan('Music')).added).toEqual([ 'Music/a.mp3' ])

      const first = await artOf(source, 'a.mp3')
      expect((await scan('Music')).added).toEqual([])

      tree['cover.jpg'] = 2
      expect((await scan('Music')).added).toEqual([ 'Music/a.mp3' ])
      expect(await artOf(source, 'a.mp3')).not.toBe(first)

      // Its file is another one by now, and still has no picture in it.
      tree['a.mp3'] = 2
      await scan('Music')
      expect(await artOf(source, 'a.mp3')).toBeDefined()

      delete tree['cover.jpg']
      await scan('Music')
      expect(await artOf(source, 'a.mp3')).toBeUndefined()
    })

    it('is heard of, even if a newer scan begins before all are found', async () => {
      const tree: Tree = Object.fromEntries(Array.from({ length: 60 }, (_, i) =>
        [ `${i}`, { '1.mp3': 1 }]))
      pick(directory('Music', tree))

      const { source, scan } = setUp()
      await source.addRoot()
      await scan('Music')
      for (const album of Object.values(tree) as Tree[])
        album['cover.jpg'] = 1

      const heard = new Set<string>()
      source.subscribe(event => {
        if (event.type === 'patch')
          for (const { id, artId } of event.tracks)
            if (artId)
              heard.add(id)
      })
      source.scan([ 'Music' ])
      await vi.waitFor(async () =>
        expect(await artOf(source, '20/1.mp3')).toBeDefined(), { interval: 1 })
      await scan('Music')
      await vi.waitFor(() =>
        expect(heard.size).toBe(60))
    })

    it('does not come back over what somebody chose', async () => {
      const tree: Tree = { 'a.mp3': 1, 'cover.jpg': 1 }
      pick(directory('Music', tree))

      const { source, scan } = setUp()
      await source.addRoot()
      await scan('Music')

      await source.setArtwork([ 'Music/a.mp3' ], null)
      tree['cover.jpg'] = 2
      tree['a.mp3']     = 2
      await scan('Music')
      expect(await artOf(source, 'a.mp3')).toBeUndefined()
    })
  })

  it('names tracks by root and path, and finds only audio', async () => {
    pick(directory('Music', { 'a.mp3': 1, 'notes.txt': 1, 'Album': { 'b.flac': 1 }}))

    const { source, scan } = setUp()

    expect(await source.addRoot()).toBe('Music')
    expect(await scan('Music')).toEqual({ added: [ 'Music/a.mp3', 'Music/Album/b.flac' ], removed: []})
  })

  it('tells two folders with the same name apart', async () => {
    pick(directory('Music', {}))

    const { source } = setUp()

    expect(await source.addRoot()).toBe('Music')
    expect(await source.addRoot()).toBe('Music (2)')
  })

  it('takes a cancelled picker for an answer', async () => {
    refuse(new DOMException('cancelled', 'AbortError'))
    expect(await setUp().source.addRoot()).toBeNull()

    refuse(new Error('broken'))
    await expect(setUp().source.addRoot()).rejects.toThrow('broken')
  })

  it('reports only differences the second time', async () => {
    const tree: Tree = { 'a.mp3': 1, 'b.mp3': 1, 'c.mp3': 1 }
    pick(directory('Music', tree))

    const { source, scan, load } = setUp()
    await source.addRoot()
    await scan('Music')
    tree['b.mp3'] = 2
    delete tree['c.mp3']

    expect(await scan('Music')).toEqual({ added: [ 'Music/b.mp3' ], removed: [ 'Music/c.mp3' ]})

    const rows = await load()
    expect(rows).toHaveLength(2)
    expect(rows[0]).not.toHaveProperty('lyrics')
    expect(await source.readTrack('Music/a.mp3')).toMatchObject({ lyrics: 'la la' })
  })

  it('keeps what was listened to while its file was being read again', async () => {
    const tree: Tree = { 'a.mp3': 1 }
    pick(directory('Music', tree))

    const { source, scan } = setUp()
    await source.addRoot()
    await scan('Music')
    await source.updateTracks([ 'Music/a.mp3' ], { playCount: 5, playedAt: 1 })
    tree['a.mp3'] = 2

    // Both are under way at once, and so are two edits of one track.
    await Promise.all([
      scan('Music'),
      source.updateTracks([ 'Music/a.mp3' ], { playCount: 6 }),
      source.updateTracks([ 'Music/a.mp3' ], { rating: 4 }),
    ])
    expect(await source.readTrack('Music/a.mp3')).toMatchObject({ playCount: 6, playedAt: 1, rating: 4 })
  })

  /* Between visits a browser forgets the grant, not the folder. */
  it('keeps tracks of a folder it may not read yet, and gets them back on a click', async () => {
    type PermissionType = { state: PermissionState }

    const permission: PermissionType = { state: 'granted' }
    pick(directory('Music', { 'a.mp3': 1 }, permission))

    const first = setUp()
    await first.source.addRoot()
    await first.scan('Music')

    permission.state       = 'prompt'

    const { source, scan } = setUp()
    expect(await scan('Music')).toEqual({ added: [], removed: []})
    await expect(source.openMedia('Music/a.mp3')).rejects.toThrow(/opened again/)

    await source.resume()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () =>
      'blob:a',
    revokeObjectURL: vi.fn() }))
    expect((await source.openMedia('Music/a.mp3')).url).toBe('blob:a')
  })

  it('forgets a folder with everything known about it', async () => {
    pick(directory('Music', { 'a.mp3': 1 }))

    const { source, scan, load } = setUp()
    await source.addRoot()
    await scan('Music')

    const waveform = { bars: new Float32Array(1), gain: -3 }
    await source.saveWaveform('Music/a.mp3', waveform)
    expect(await source.readWaveform('Music/a.mp3')).toEqual(waveform)
    await source.forgetRoots([ 'Music' ], [])

    expect(await load()).toEqual([])
    expect(await source.readWaveform('Music/a.mp3')).toBeNull()
  })

  it('stores edits, and clears what an edit clears', async () => {
    pick(directory('Music', { 'a.mp3': 1 }))

    const { source, scan } = setUp()
    await source.addRoot()
    await scan('Music')
    await source.updateTracks([ 'Music/a.mp3' ], { title: 'New', lyrics: undefined })

    expect(await source.readTrack('Music/a.mp3')).toMatchObject({ title: 'New', artist: 'Artist', lyrics: undefined })
  })
})
