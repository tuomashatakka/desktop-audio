/** What the engine does as its queue is changed, and with one from the last session. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { idsOf, makeTrack } from '../../helpers/fixtures'
import { a, album, b, c, current, setUp, settle } from '../../helpers/playing'


beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the queue', () => {
  it('starts playing when something is queued on silence', async () => {
    const { engine } = setUp()
    engine.enqueue([ b, c ])
    await settle()

    expect(current(engine)).toBe('b')
    expect(idsOf(engine.getState().queue)).toEqual([ 'b', 'c' ])
  })

  it('is about to play what comes next when the current one is removed while paused', async () => {
    const { engine, deckOf } = setUp()
    engine.playQueue(album)
    await settle()
    engine.pause()
    engine.removeFromQueue([ 'a' ])
    expect(engine.getState()).toMatchObject({ currentTrack: b, isPlaying: false, queueIndex: 0 })

    await settle()
    expect(deckOf('b').paused).toBe(true)
    engine.enqueue([ a ])
    expect(idsOf(engine.getState().queue)).toEqual([ 'b', 'c', 'a' ])
    expect(engine.getState().isPlaying).toBe(false)

    engine.toggle()
    await settle()
    expect(deckOf('b').paused).toBe(false)
  })

  it('keeps what is queued when stopped, and starts on it again', async () => {
    const { engine } = setUp()
    engine.playQueue([ a, b ])
    await settle()
    engine.stop()

    engine.enqueue([ c ])
    expect(engine.getState()).toMatchObject({ currentTrack: null, isPlaying: false })
    expect(idsOf(engine.getState().queue)).toEqual([ 'a', 'b', 'c' ])
    engine.toggle()
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: true })
  })

  it('goes round when the last one is removed, if that is how it is played', async () => {
    const { engine } = setUp()
    engine.setRepeat('all')
    engine.playQueue(album, 2)
    await settle()
    engine.removeFromQueue([ 'c' ])
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: true })
  })

  it('goes on in the order it is played, and says what that is', async () => {
    const many       = [ ...'abcdefgh' ].map(id =>
      makeTrack({ id, duration: 100 }))
    const { engine } = setUp()
    engine.playQueue(many)
    engine.setShuffle(true)
    await settle()

    const first  = engine.getState().upcoming!
    engine.next()

    const second = engine.getState().upcoming!
    engine.previous()
    expect(current(engine)).toBe('a')

    engine.removeFromQueue([ 'a', first.id ])
    expect(current(engine)).toBe(second.id)
  })

  it('carries on with what follows when the current track is removed', async () => {
    const { engine } = setUp()
    engine.playQueue(album)
    await settle()

    engine.removeFromQueue([ 'a', 'b' ])
    await settle()
    expect(current(engine)).toBe('c')

    engine.removeFromQueue([ 'c' ])
    expect(engine.getState()).toMatchObject({ currentTrack: null, isPlaying: false, queue: []})
  })

  it('clears down to what is playing', () => {
    const { engine } = setUp()
    engine.playQueue(album, 1)
    engine.clearQueue()

    expect(idsOf(engine.getState().queue)).toEqual([ 'b' ])
    expect(engine.getState().queueIndex).toBe(0)
  })

  it('takes in edited copies, and says nothing when there are none', () => {
    const { engine } = setUp()
    engine.playQueue(album)

    const onState = vi.fn()
    engine.subscribe(onState)

    engine.refreshTracks(new Map(album.map(track =>
      [ track.id, track ])))
    expect(onState).not.toHaveBeenCalled()

    engine.refreshTracks(new Map([[ 'a', { ...a, title: 'Edited' }]]))
    expect(engine.getState().currentTrack?.title).toBe('Edited')
    expect(engine.getState().queue[0]?.title).toBe('Edited')
  })
})

describe('a restored session', () => {
  it('comes back paused, and resumes from where it was left', async () => {
    const { engine, deckOf } = setUp()
    engine.recall([ a ])
    engine.restore({ tracks: album, index: 1, position: 42 })
    await settle()

    expect(engine.getState()).toMatchObject({ currentTrack: b, queueIndex: 1, isPlaying: false, history: [ a ]})
    expect(engine.getTime()).toBe(42)

    deckOf('b').become(100)
    expect(deckOf('b').currentTime).toBe(42)
    expect(deckOf('b').play).not.toHaveBeenCalled()

    engine.resume()
    await settle()
    expect(deckOf('b').play).toHaveBeenCalledOnce()
  })

  it('neither says nor plays anything when its file has gone, until it is asked to', async () => {
    const { engine, onFailure, deckOf } = setUp()
    engine.restore({ tracks: album, index: 0, position: 42 })
    await settle()
    deckOf('a').fire('error')
    await settle()

    expect(onFailure).not.toHaveBeenCalled()
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: false, isLoading: false })

    engine.resume()
    await settle()
    deckOf('a').fire('error')
    await settle()
    expect(onFailure).toHaveBeenCalledOnce()
    expect(current(engine)).toBe('b')
  })

  it('gives way to anything already playing', () => {
    const { engine } = setUp()
    engine.play(c)
    engine.restore({ tracks: album, index: 0, position: 0 })

    expect(current(engine)).toBe('c')
  })
})
