/** How the engine takes leave: of the listener for the night, and of a track for a while. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Bookmarks } from '../../../src/app/services/playback/bookmarks'
import { PlaybackEngine } from '../../../src/app/services/playback/engine'
import { audioContexts, audioElements } from '../../helpers/fakeAudio'
import type { FakeAudio } from '../../helpers/fakeAudio'
import { makeTrack } from '../../helpers/fixtures'
import { a, album, b, current, handle, hush, setUp, settle } from '../../helpers/playing'


beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('turning in', () => {
  const MINUTE = 60_000

  /** The gain everything goes through last, if it was made to go down. */
  const fades = () =>
    (audioContexts[0]?.gains ?? []).filter(({ gain, connect }) =>
      connect.mock.lastCall?.[0] === audioContexts[0]?.destination &&
      gain.linearRampToValueAtTime.mock.lastCall?.[0] === 0)

  /** Every level that gain was set to outright, in order. */
  const heldAt = () =>
    fades()[0]?.gain.setValueAtTime.mock.calls.map(([ level ]) =>
      level as number)

  async function playing () {
    const setup = setUp()
    setup.engine.playQueue(album)
    await settle()
    setup.deckOf('a').become(100)
    return setup
  }

  it('fades out ahead of time, pauses, and is as loud as before in the morning', async () => {
    const { engine } = await playing()
    engine.setSleep(15)
    expect(engine.getState().sleep).toEqual({ after: 15, at: Date.now() + 15 * MINUTE })

    await vi.advanceTimersByTimeAsync(14 * MINUTE)
    expect(fades()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(MINUTE - 1000)
    expect(fades()).toHaveLength(1)
    expect(engine.getState().isPlaying).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    expect(engine.getState()).toMatchObject({ isPlaying: false, sleep: null, currentTrack: a })
    // A ramp that is taken away never was, so silence has to be said out loud.
    expect(heldAt()?.slice(-2)).toEqual([ 0, 1 ])
    expect(fades()[0]?.gain.setValueAtTime.mock.lastCall?.[1]).toBeGreaterThan(0.1)
  })

  it('goes on fading when the volume is moved', async () => {
    const { engine } = await playing()
    engine.setSleep(15)
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 10_000)

    const [ night ] = fades()
    night?.gain.cancelScheduledValues.mockClear()
    engine.setVolume(0.7)
    expect(night?.gain.cancelScheduledValues).not.toHaveBeenCalled()
  })

  it('stops as soon as it can when the computer slept through the moment', async () => {
    const { engine, deckOf } = await playing()
    engine.setSleep(15)
    // Timers stand still meanwhile, the clock on the wall does not.
    vi.setSystemTime(Date.now() + 60 * MINUTE)

    deckOf('a').reach(10)
    expect(engine.getState()).toMatchObject({ isPlaying: false, sleep: null })
    engine.resume()
    deckOf('a').reach(11)
    expect(engine.getState().isPlaying).toBe(true)
  })

  it('plays when asked to after a moment that was slept through while paused', async () => {
    const { engine, deckOf } = await playing()
    engine.setSleep(15)
    engine.pause()
    vi.setSystemTime(Date.now() + 60 * MINUTE)

    engine.resume()
    deckOf('a').reach(10)
    expect(engine.getState()).toMatchObject({ isPlaying: true, sleep: null })
  })

  it('does not, if one thinks better of it', async () => {
    const { engine } = await playing()
    engine.setSleep(15)
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1000)
    engine.setSleep(null)
    expect(fades()[0]?.gain.setTargetAtTime.mock.lastCall?.[0]).toBe(1)

    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(engine.getState()).toMatchObject({ isPlaying: true, sleep: null })
  })

  it('does not leave a silence for later when nothing was playing by then', async () => {
    const { engine } = await playing()
    engine.setSleep(15)
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 10_000)
    engine.pause()
    await vi.advanceTimersByTimeAsync(20_000)

    expect(engine.getState().sleep).toBeNull()
    expect(heldAt()).not.toContain(0)
    expect(fades()[0]?.gain.setTargetAtTime.mock.lastCall?.[0]).toBe(1)
  })

  it('fades in what time there is when it was paused as that was to begin', async () => {
    const { engine } = await playing()
    engine.setSleep(15)
    engine.pause()
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 8000)
    expect(fades()).toHaveLength(0)

    engine.resume()
    expect(fades()[0]?.gain.linearRampToValueAtTime.mock.lastCall).toEqual([ 0, 8 ])
  })

  it('is not kept awake by a track that fails', async () => {
    const { engine, deckOf } = await playing()
    engine.setSleep(15)
    vi.setSystemTime(Date.now() + 60 * MINUTE)
    deckOf('a').fire('error')
    await settle()
    expect(engine.getState()).toMatchObject({ isPlaying: false, sleep: null, currentTrack: a })
  })

  it('stops after the track, however it would have gone on', async () => {
    const { engine, deckOf } = await playing()
    engine.setCrossfade(10)
    engine.setSleep('track')

    deckOf('a').reach(95)
    await settle()
    expect(current(engine)).toBe('a')
    deckOf('a').finish()
    await settle()
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: false, sleep: null })
  })

  it('stops after the track even when told so in its last moment', async () => {
    const { engine, deckOf } = await playing()
    deckOf('a').reach(90)
    await settle()
    deckOf('b').become(100)
    deckOf('a').reach(99.7)
    engine.setSleep('track')

    await vi.advanceTimersByTimeAsync(1000)
    expect(current(engine)).toBe('a')
    deckOf('a').finish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: false, sleep: null })
  })

  it('stops with a track that will not play, or that was stopped', async () => {
    const { engine, deckOf } = await playing()
    engine.setSleep('track')
    deckOf('a').fire('error')
    await settle()
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: false, sleep: null })

    engine.play(b)
    engine.setSleep('track')
    engine.stop()
    expect(engine.getState().sleep).toBeNull()
  })

  it('stops after a track that is on repeat, which is on repeat again after that', async () => {
    const { engine, deckOf } = await playing()
    engine.setRepeat('one')
    engine.setSleep('track')
    expect(deckOf('a').loop).toBe(false)

    deckOf('a').finish()
    expect(engine.getState().isPlaying).toBe(false)
    expect(deckOf('a').loop).toBe(true)
  })
})

describe('a long track', () => {
  const book = makeTrack({ id: 'book', duration: 36_000 })

  function setUpBook () {
    const onCarryOn = vi.fn()
    const onHeard   = vi.fn()
    const engine    = new PlaybackEngine({ openMedia: async id =>
      handle(id),
    bookmarks: new Bookmarks(),
    onCarryOn })
    engine.subscribeHeard(onHeard)

    const deckOf = (id: string) =>
      audioElements.find(({ src }) =>
        src === id) as FakeAudio
    const open = async (track: typeof book) => {
      engine.play(track)
      await settle()
      deckOf(track.id).become(track.duration)
      await settle()
    }
    return { engine, deckOf, open, onCarryOn, onHeard }
  }

  it('goes on from where it was left when something else was played in between', async () => {
    const { engine, deckOf, open, onCarryOn } = setUpBook()
    await open(book)
    expect(onCarryOn).not.toHaveBeenCalled()
    deckOf('book').reach(5000)

    await open(a)
    expect(engine.getTime()).toBe(0)
    await open(book)
    expect(engine.getTime()).toBe(5000)
    expect(deckOf('book').currentTime).toBe(5000)
    expect(onCarryOn).toHaveBeenCalledExactlyOnceWith(book, 5000)
  })

  it('stays where it is when it is asked for once more, and starts over when told to', async () => {
    const { engine, deckOf, open } = setUpBook()
    await open(book)
    deckOf('book').reach(5000)
    await open(book)
    expect(deckOf('book').currentTime).toBe(5000)

    engine.previous()
    await hush()
    expect(deckOf('book').currentTime).toBe(0)
  })

  it('starts over once it has been heard to the end, or was stopped at the beginning', async () => {
    const { engine, deckOf, open } = setUpBook()
    await open(book)
    deckOf('book').reach(35_990)
    deckOf('book').finish()
    await settle()
    await open(book)
    expect(engine.getTime()).toBe(0)

    deckOf('book').reach(5000)
    engine.stop()
    await open(book)
    expect(engine.getTime()).toBe(5000)
  })

  it('keeps its place when its file fails, or it is stopped for the night', async () => {
    const { engine, deckOf, open } = setUpBook()
    await open(book)
    deckOf('book').reach(5000)

    // Letting go of the file has the element report where it is by then: nowhere.
    const deck = deckOf('book')
    deck.fire('error')
    deck.currentTime = 0
    deck.fire('timeupdate')
    await settle()
    expect(engine.getTime()).toBe(5000)

    engine.resume()
    await settle()
    expect(engine.getTime()).toBe(5000)
    engine.setSleep('track')
    engine.stop()
    await open(book)
    expect(engine.getTime()).toBe(5000)
  })

  it('keeps last session\'s place when something is started before it is put back', async () => {
    const { engine, open } = setUpBook()
    await open(a)
    engine.restore({ tracks: [ b, book ], index: 1, position: 700 })
    expect(engine.getState().currentTrack).toBe(a)

    await open(book)
    expect(engine.getTime()).toBe(700)
  })

  it('has just begun when it goes on from the middle, as far as "previous" is concerned', async () => {
    const { engine, deckOf, open } = setUpBook()
    await open(book)
    deckOf('book').reach(5000)

    engine.playQueue([ a, book ], 1)
    await settle()
    expect(engine.getTime()).toBe(5000)
    engine.previous()
    expect(current(engine)).toBe('a')
    engine.next()
    await settle()
    expect(engine.getTime()).toBe(5000)
  })

  it('goes where one asked for while it was still opening', async () => {
    const opening = Promise.withResolvers<ReturnType<typeof handle>>()
    const marks   = new Bookmarks()
    marks.leave(book, 5000)

    const engine = new PlaybackEngine({ openMedia: async () =>
      await opening.promise,
    bookmarks: marks })
    engine.play(book)
    engine.seek(8000)
    opening.resolve(handle('book'))
    await settle()

    const deck = audioElements.find(({ src }) =>
      src === 'book')
    deck?.become(book.duration)
    expect(deck?.currentTime).toBe(8000)
  })

  it('goes on in turn, when the queue gets to it', async () => {
    const { engine, deckOf, open } = setUpBook()
    await open(book)
    deckOf('book').reach(5000)

    engine.playQueue([ a, book ])
    await hush()
    deckOf('a').become(100)
    deckOf('a').reach(90)
    await settle()
    deckOf('book').become(book.duration)
    deckOf('a').reach(99.9)
    await vi.advanceTimersByTimeAsync(200)
    expect(engine.getState().currentTrack).toBe(book)
    expect(deckOf('book').currentTime).toBe(5000)
  })
})
