import { describe, expect, it, vi } from 'vitest'
import type { ElectronAPI } from '../../src/global'
import { BrowserHost, ElectronHost, IpcDataSource } from '../../src/app/data'
import type { DataEvent } from '../../src/app/data/DataSource'


/** The preload bridge: every method a spy, events delivered by `emit`. */
function fakeBridge () {
  let deliver: ((event: DataEvent) => void) | null = null
  const calls                                      = new Map<string, ReturnType<typeof vi.fn>>()

  const ipc = new Proxy({} as ElectronAPI, {
    get: (_target, method: string) => {
      if (!calls.has(method))
        calls.set(method, vi.fn())
      return calls.get(method)
    },
  })

  vi.mocked(ipc.onLibraryEvent).mockImplementation(listener => {
    deliver = listener
    return () => {
      deliver = null
    }
  })

  return { ipc,
    emit: (event: DataEvent) =>
      deliver?.(event) }
}

describe('IpcDataSource', () => {
  it('relays library events until it is told to stop', () => {
    const { ipc, emit } = fakeBridge()
    const listener      = vi.fn()
    const subscription  = new IpcDataSource(ipc).subscribe(listener)

    emit({ type: 'hydrate-done' })
    subscription.dispose()
    subscription.dispose()
    emit({ type: 'hydrate-done' })

    expect(listener).toHaveBeenCalledExactlyOnceWith({ type: 'hydrate-done' })
  })

  it('addresses audio and covers without asking anyone', async () => {
    const { ipc } = fakeBridge()
    const source  = new IpcDataSource(ipc)

    const [ one, again ] = [ await source.openMedia('/music/100% #1? é.mp3'), await source.openMedia('/music/100% #1? é.mp3') ]
    expect(one.url.split('#')[0]).toBe('media://track/%2Fmusic%2F100%25%20%231%3F%20%C3%A9.mp3')
    // Or one that was missing once would not be asked for again.
    expect(again.url).not.toBe(one.url)
    expect(source.artworkUrl('abc')).toBe('media://artwork/abc')
  })

  /* `forgetRoots([])` reaching a `DELETE … WHERE` is not worth finding out about. */
  it('does not bother the database with an empty list', async () => {
    const { ipc } = fakeBridge()
    const source  = new IpcDataSource(ipc)
    await source.forgetRoots([], [])
    await source.forgetTracks([])
    await source.forgetTracks([ 'a' ])

    expect(ipc.forgetRoots).not.toHaveBeenCalled()
    expect(ipc.forgetTracks).toHaveBeenCalledExactlyOnceWith([ 'a' ])
  })

  it('leaves the file alone unless asked otherwise', async () => {
    const { ipc } = fakeBridge()
    const source  = new IpcDataSource(ipc)
    await source.updateTracks([ 'a' ], { title: 'New' })
    await source.updateTracks([ 'a' ], { title: 'New' }, true)

    expect(vi.mocked(ipc.updateTracks).mock.calls).toEqual([
      [[ 'a' ], { title: 'New' }, false ],
      [[ 'a' ], { title: 'New' }, true ],
    ])
  })

  it('sends a cover as bytes, and clearing one as nothing', async () => {
    const { ipc }     = fakeBridge()
    const source      = new IpcDataSource(ipc)
    const image       = new Blob([], { type: 'image/png' })
    image.arrayBuffer = async () =>
      Uint8Array.from([ 1, 2 ]).buffer
    vi.mocked(ipc.setArtwork).mockResolvedValue({ artId: 'x', problem: null })
    await source.setArtwork([ 'a', 'b' ], image)
    await source.setArtwork([ 'a' ], null)

    expect(vi.mocked(ipc.setArtwork).mock.calls).toEqual([
      [[ 'a', 'b' ], { mime: 'image/png', data: Uint8Array.from([ 1, 2 ]) }, false ],
      [[ 'a' ], null, false ],
    ])
  })

  // The app may be closed right after, and what has not been sent by then is lost.
  it('sends an edit of very many tracks in portions, all of them on the spot', async () => {
    const { ipc } = fakeBridge()
    const ids     = Array.from({ length: 12_000 }, (_, i) =>
      `${i}`)
    let release    = () => {}
    const answered = new Promise<void>(resolve => {
      release = resolve
    })
    vi.mocked(ipc.updateTracks).mockRejectedValueOnce(new Error('read-only'))
      .mockReturnValue(answered)

    const settled = vi.fn()
    const edit    = new IpcDataSource(ipc).updateTracks(ids, { genre: 'All' })
      .finally(settled)
    edit.catch(() => {})
    expect(ipc.updateTracks).toHaveBeenCalledTimes(3)

    expect(vi.mocked(ipc.updateTracks).mock.calls.flatMap(([ portion ]) =>
      portion)).toEqual(ids)
    expect(settled).not.toHaveBeenCalled()
    release()
    await expect(edit).rejects.toThrow('read-only')
  })

  /* Bytes can arrive as a view at any offset, and a Float32Array cannot. */
  it('gets the same waveform back, however its bytes are aligned', async () => {
    const { ipc } = fakeBridge()
    const source  = new IpcDataSource(ipc)
    const bars    = Float32Array.from([ 0.25, 0.5, 1 ])
    await source.saveWaveform('a', { bars, gain: -6.5 })

    const { bars: bytes, gain } = vi.mocked(ipc.saveWaveform).mock.calls[0]![1]

    const shifted = new Uint8Array(bytes.length + 1)
    shifted.set(bytes, 1)
    vi.mocked(ipc.readWaveform).mockResolvedValue({ bars: shifted.subarray(1), gain })
    expect(await source.readWaveform('a')).toEqual({ bars, gain: -6.5 })

    vi.mocked(ipc.readWaveform).mockResolvedValue(null)
    expect(await source.readWaveform('a')).toBeNull()
  })

  it('says what is missing when there is no bridge', () => {
    expect(() =>
      new IpcDataSource()).toThrow(/preload bridge/)
    expect(() =>
      new ElectronHost()).toThrow(/preload bridge/)
  })
})

describe('the hosts', () => {
  it('Electron\'s drives the window', () => {
    const { ipc } = fakeBridge()
    const host    = new ElectronHost(ipc)
    host.setWindowSize(400, 72)
    host.revealFile('/music/a.mp3')

    expect(host.hasWindowControls).toBe(true)
    expect(ipc.setWindowSize).toHaveBeenCalledWith(400, 72)
    expect(ipc.revealFile).toHaveBeenCalledWith('/music/a.mp3')
  })

  it('the browser\'s admits there is none', async () => {
    const host = new BrowserHost()

    expect(host.hasWindowControls).toBe(false)
    expect(host.minimizeWindow).not.toThrow()
    expect(await host.getMusicDir()).toBeNull()
    expect('revealFile' in host).toBe(false)
  })
})
