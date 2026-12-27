import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryStore } from '../../src/app/services/libraryStore'
import { fakeData } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'


const at = (path: string) =>
  makeTrack({ path, id: path })

const one = at('/music/one.mp3')
const two = at('/music/sub/two.mp3')

function setUp (roots: readonly string[] | null = [ '/music' ]) {
  const data    = fakeData()
  const onError = vi.fn()
  const store   = new LibraryStore(data, { onError })
  if (roots)
    store.setRoots(roots)
  return { data, store, onError }
}

const shown = (store: LibraryStore) =>
  idsOf(store.getSnapshot().tracks)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('loading', () => {
  it('loads and scans once it knows its folders, and not before', () => {
    const { data, store } = setUp(null)
    expect(data.load).not.toHaveBeenCalled()

    store.setRoots([ '/music' ])
    expect(data.load).toHaveBeenCalledOnce()
    expect(data.scan).toHaveBeenCalledExactlyOnceWith([ '/music' ])
  })

  // Removed, and the app closed before that was final: what is stored is still there then.
  it('loads what is stored when the first folder is only added later', () => {
    const { data, store } = setUp([])
    expect(store.getSnapshot().hydrated).toBe(true)
    expect(data.load).not.toHaveBeenCalled()

    store.setRoots([ '/music' ])
    expect(data.load).toHaveBeenCalledOnce()
    store.setRoots([ '/music', '/more' ])
    expect(data.load).toHaveBeenCalledOnce()
  })

  it('is not hydrated until the source has said everything it had', () => {
    const { data, store } = setUp()
    data.emit({ type: 'hydrate-batch', tracks: [ one, two ]})
    expect(store.getSnapshot().hydrated).toBe(false)

    data.emit({ type: 'hydrate-done' })
    expect(store.getSnapshot()).toMatchObject({ hydrated: true, tracks: [ one, two ]})
    expect(store.getSnapshot().folders[0]?.children[0]?.path).toBe('/music/sub')
  })

  it('prefers what a scan said over an older stored row', () => {
    const { data, store } = setUp()
    const fresh           = { ...one, title: 'Fresh' }
    data.emit({ type: 'patch', tracks: [ fresh ], removed: []})
    data.emit({ type: 'hydrate-batch', tracks: [ one ]})
    data.emit({ type: 'hydrate-done' })

    expect(store.getSnapshot().tracks).toEqual([ fresh ])
  })

  /* A stream of a thousand batches must not be a thousand renders. */
  it('publishes a burst of batches together', () => {
    const { data, store } = setUp()
    const listener        = vi.fn()
    store.subscribe(listener)

    for (let i = 0; i < 50; i++)
      data.emit({ type: 'patch', tracks: [ at(`/music/${i}.mp3`) ], removed: []})
    vi.advanceTimersByTime(1000)

    expect(listener.mock.calls.length).toBeLessThanOrEqual(2)
    expect(shown(store)).toHaveLength(50)
  })
})

describe('changes', () => {
  function loaded (roots?: readonly string[]) {
    const setup = setUp(roots)
    setup.data.emit({ type: 'hydrate-batch', tracks: [ one, two ]})
    setup.data.emit({ type: 'hydrate-done' })
    return setup
  }

  it('drops what a scan found missing, folder and all', () => {
    const { data, store } = loaded()
    data.emit({ type: 'patch', tracks: [], removed: [ two.id ]})
    vi.advanceTimersByTime(1000)

    expect(shown(store)).toEqual([ one.id ])
    expect(store.getSnapshot().folders[0]?.children).toEqual([])
  })

  it('keeps the folder tree as it is when only tags changed', () => {
    const { data, store } = loaded()
    const { folders }     = store.getSnapshot()
    data.emit({ type: 'patch', tracks: [{ ...one, title: 'Edited' }], removed: []})
    vi.advanceTimersByTime(1000)

    expect(store.getSnapshot().tracks[0]?.title).toBe('Edited')
    expect(store.getSnapshot().folders).toBe(folders)
  })

  it('lets go of a removed folder, but not of what another one still covers', () => {
    const { data, store } = loaded([ '/music', '/music/sub' ])
    store.setRoots([ '/music/sub' ])
    expect(shown(store)).toEqual([ two.id ])

    // What is stored — edits included — outlives it for as long as it can be undone.
    expect(data.forgetRoots).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(data.forgetRoots).toHaveBeenCalledExactlyOnceWith([ '/music' ], [ '/music/sub' ])
  })

  it('does not take back what a scan that was under way still says of a removed folder', () => {
    const { store, data } = setUp([ '/music', '/wrong' ])
    store.setRoots([ '/music' ])

    data.emit({ type: 'patch', tracks: [ makeTrack({ id: '/wrong/1.mp3' }), makeTrack({ id: '/music/1.mp3' }) ], removed: []})
    data.emit({ type: 'scan-done', totalCount: 1 })
    expect(store.getSnapshot().tracks.map(({ id }) =>
      id)).toEqual([ '/music/1.mp3' ])
  })

  it('brings a folder back as it was when removing it was a mistake', () => {
    const { data, store } = loaded()
    store.setRoots([])
    expect(shown(store)).toEqual([])

    store.setRoots([ '/music' ])
    expect(data.load).toHaveBeenCalledTimes(2)
    data.emit({ type: 'hydrate-batch', tracks: [ one, two ]})
    data.emit({ type: 'hydrate-done' })
    vi.advanceTimersByTime(60_000)

    expect(shown(store)).toEqual([ one.id, two.id ])
    expect(data.forgetRoots).not.toHaveBeenCalled()
  })

  it('hides rows no folder covers, and forgets them unless that would be all of them', () => {
    const { data, store } = setUp()
    data.emit({ type: 'hydrate-batch', tracks: [ one, at('/gone/x.mp3') ]})
    data.emit({ type: 'hydrate-done' })
    expect(shown(store)).toEqual([ one.id ])
    expect(data.forgetTracks).toHaveBeenCalledExactlyOnceWith([ '/gone/x.mp3' ])

    const elsewhere = setUp([ '/other' ])
    elsewhere.data.emit({ type: 'hydrate-batch', tracks: [ one ]})
    elsewhere.data.emit({ type: 'hydrate-done' })
    expect(shown(elsewhere.store)).toEqual([])
    expect(elsewhere.data.forgetTracks).not.toHaveBeenCalled()
  })

  it('ends up with the newest folders, also when one is toggled while the tree is growing', async () => {
    const { data, store } = setUp()
    const add             = (name: string) =>
      data.emit({ type:    'patch',
        removed: [],
        tracks:  Array.from({ length: 2500 }, (_, i) =>
          at(`/music/${name}/${i}.mp3`)) })
    const names = () =>
      store.getSnapshot().folders[0]?.children.map(({ name }) =>
        name)

    vi.useRealTimers()
    add('one')
    data.emit({ type: 'hydrate-done' })
    await vi.waitFor(() =>
      expect(names()).toEqual([ 'one' ]))

    add('two')
    data.emit({ type: 'scan-done', totalCount: 5000 })
    add('three')
    data.emit({ type: 'scan-done', totalCount: 7500 })
    store.toggleFolder('/music')
    await vi.waitFor(() =>
      expect(names()).toEqual([ 'one', 'three', 'two' ]))
    expect(store.getSnapshot().folders[0]?.expanded).toBe(false)
  })

  it('gets through an edit of very many tracks as well', async () => {
    const { data, store } = setUp()
    const many            = Array.from({ length: 5000 }, (_, i) =>
      at(`/music/${i}.mp3`))
    data.emit({ type: 'hydrate-batch', tracks: many })
    data.emit({ type: 'hydrate-done' })

    vi.useRealTimers()
    await store.updateTracks(idsOf(many), { genre: 'All' })
    expect(new Set(store.getSnapshot().tracks.map(({ genre }) =>
      genre))).toEqual(new Set([ 'All' ]))
  })

  it('shows an edit at once and rejects if it could not be stored', async () => {
    const { data, store } = loaded()
    vi.mocked(data.updateTracks).mockRejectedValueOnce(new Error('read-only'))

    const edit = store.updateTracks([ one.id, two.id ], { album: 'Same' }, true)

    expect(store.getSnapshot().tracks.map(track =>
      track.album)).toEqual([ 'Same', 'Same' ])
    expect(data.updateTracks).toHaveBeenCalledExactlyOnceWith([ one.id, two.id ], { album: 'Same' }, true)
    await expect(edit).rejects.toThrow('read-only')
  })

  it('takes the new cover\'s id from the source', async () => {
    const { data, store } = loaded()
    vi.mocked(data.setArtwork).mockResolvedValueOnce({ artId: 'hash', problem: null })
    await store.setArtwork([ one.id ], new Blob([ 'x' ]))

    expect(store.getSnapshot().tracks[0]?.artId).toBe('hash')
  })

  it('shows a cover the library has taken, even if a file has not', async () => {
    const { data, store } = loaded()
    vi.mocked(data.setArtwork).mockResolvedValueOnce({ artId: 'hash', problem: '1 of 2 files' })

    await expect(store.setArtwork([ one.id, two.id ], new Blob([ 'x' ]), true)).rejects.toThrow('1 of 2 files')
    expect(store.getSnapshot().tracks.map(({ artId }) =>
      artId)).toEqual([ 'hash', 'hash' ])
  })
})

describe('scanning', () => {
  it('leaves it to somebody whether a drive is coming back', () => {
    const releaseDrives   = vi.fn(async () => {})
    const onDriveReplaced = vi.fn()
    const data            = fakeData({ releaseDrives })
    new LibraryStore(data, { onDriveReplaced }).setRoots([ '/music' ])

    data.emit({ type: 'drive-replaced', folder: '/music/nas', missing: 3, starts: [ '/music/nas', '/mnt/nas' ]})

    const [ event, release ] = onDriveReplaced.mock.calls[0]!
    expect(event).toMatchObject({ folder: '/music/nas', missing: 3 })
    expect(releaseDrives).not.toHaveBeenCalled()
    release()
    expect(releaseDrives).toHaveBeenCalledExactlyOnceWith([ '/music/nas', '/mnt/nas' ])
  })

  it('reports progress, and stops on an error', () => {
    const { data, store, onError } = setUp()
    data.emit({ type: 'scan-start' })
    data.emit({ type: 'scan-progress', seen: 40 })
    expect(store.getSnapshot()).toMatchObject({ scanning: true, scanned: 40 })

    data.emit({ type: 'error', message: 'disk on fire' })
    expect(store.getSnapshot().scanning).toBe(false)
    expect(onError).toHaveBeenCalledExactlyOnceWith('disk on fire')
  })
})
