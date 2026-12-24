import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlaybackEngine, RATE_BOUNDS, RATE_STEP } from '../../../src/app/services/playback/engine'
import type { MediaHandle } from '../../../src/app/data/DataSource'
import { audioContexts, audioElements } from '../../helpers/fakeAudio'
import type { FakeAudio } from '../../helpers/fakeAudio'
import { idsOf, makeTrack } from '../../helpers/fixtures'


const album = [ 'a', 'b', 'c' ].map(id =>
  makeTrack({ id, title: id.toUpperCase(), duration: 100 }))

const [ a, b, c ] = album as [ typeof album[0], typeof album[0], typeof album[0] ]

const handle = (url: string): MediaHandle =>
  ({ url, dispose: vi.fn() })

function setUp (openMedia = async (id: string) =>
  handle(id), onGiveUp?: (failures: number) => void) {
  const onFailure = vi.fn()
  const engine    = new PlaybackEngine({ openMedia, onFailure, onGiveUp })

  /** The deck a track is loaded on, or fails the test. */
  const deckOf = (id: string): FakeAudio => {
    const deck = audioElements.find(({ src }) =>
      src === id)
    expect(deck, `a deck holding ${id}`).toBeDefined()
    return deck as FakeAudio
  }

  return { engine, onFailure, deckOf }
}

/** Lets the promises behind a load or a `play()` settle. */
const settle = () =>
  vi.advanceTimersByTimeAsync(0)

const current = (engine: PlaybackEngine) =>
  engine.getState().currentTrack?.id ?? null

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('playing', () => {
  it('plays the track it is given, and says so', async () => {
    const { engine, deckOf } = setUp()

    engine.play(a)
    expect(engine.getState()).toMatchObject({ currentTrack: a, isPlaying: true, isLoading: true })

    await settle()
    deckOf('a').become(101)
    expect(deckOf('a').play).toHaveBeenCalledOnce()
    expect(engine.getState()).toMatchObject({ isPlaying: true, isLoading: false, duration: 101 })
  })

  // Skipping through a list issues loads faster than they finish. The last one
  // asked for used to lose to whichever happened to resolve last.
  it('ends up on the last track asked for, whatever order loads finish in', async () => {
    const pending            = new Map<string, (media: MediaHandle) => void>()
    const { engine, deckOf } = setUp(id =>
      new Promise(resolve => {
        pending.set(id, resolve)
      }))

    engine.playQueue(album)
    engine.next()
    engine.next()

    const stale = handle('a')
    pending.get('c')?.(handle('c'))
    await settle()
    pending.get('a')?.(stale)
    pending.get('b')?.(handle('b'))
    await settle()

    expect(current(engine)).toBe('c')
    expect(deckOf('c').play).toHaveBeenCalledOnce()
    expect(stale.dispose).toHaveBeenCalledOnce()
  })

  it('publishes time to its own subscribers and leaves state subscribers alone', async () => {
    const { engine, deckOf } = setUp()
    engine.play(a)
    await settle()
    deckOf('a').become(100)

    const onState = vi.fn()
    const onTime  = vi.fn()
    engine.subscribe(onState)
    engine.subscribeTime(onTime)
    deckOf('a').reach(12)

    expect(engine.getTime()).toBe(12)
    expect(onTime).toHaveBeenCalledOnce()
    expect(onState).not.toHaveBeenCalled()
  })

  it('keeps a history, newest first, without repeats', async () => {
    const { engine } = setUp()
    engine.playQueue(album)
    engine.jumpTo('b')
    engine.jumpTo('a')
    await settle()

    expect(idsOf(engine.getState().history)).toEqual([ 'a', 'b' ])
  })
})

describe('the end of a track', () => {
  async function playing (setup: ReturnType<typeof setUp>, duration = 100) {
    setup.engine.playQueue(album)
    await settle()
    setup.deckOf('a').become(duration)
  }

  it('has the next one open before this one is over, and swaps to it on time', async () => {
    const setup              = setUp()
    const { engine, deckOf } = setup
    await playing(setup)

    deckOf('a').reach(85)
    await settle()

    const next = deckOf('b')
    next.become(100)
    expect(next.play).not.toHaveBeenCalled()

    deckOf('a').reach(99.5)
    await vi.advanceTimersByTimeAsync(500)

    expect(next.play).toHaveBeenCalledOnce()
    expect(current(engine)).toBe('b')
    // The outgoing deck finishing its last samples is not a second handover.
    deckOf('a').finish()
    expect(current(engine)).toBe('b')
  })

  it('still moves on when nothing was prepared', async () => {
    const setup = setUp()
    await playing(setup)

    setup.deckOf('a').finish()
    await settle()

    expect(current(setup.engine)).toBe('b')
    expect(setup.engine.getState().isPlaying).toBe(true)
  })

  it('stops after the last track, or goes round again', async () => {
    const setup = setUp()
    await playing(setup)
    setup.engine.jumpTo('c')
    await settle()
    setup.deckOf('c').become(100)
    setup.deckOf('c').finish()

    expect(setup.engine.getState().isPlaying).toBe(false)
    expect(setup.engine.getTime()).toBe(0)

    setup.engine.setRepeat('all')
    setup.engine.resume()
    await settle()
    setup.deckOf('c').finish()
    await settle()
    expect(current(setup.engine)).toBe('a')
  })

  it('leaves looping one track to the element', async () => {
    const setup = setUp()
    setup.engine.setRepeat('one')
    await playing(setup)

    expect(setup.deckOf('a').loop).toBe(true)
    setup.deckOf('a').reach(99.9)
    await vi.advanceTimersByTimeAsync(1000)
    expect(current(setup.engine)).toBe('a')
  })

  it('goes back to the start of the one that is fading out, not to where it had got', async () => {
    const { engine, deckOf } = setUp()
    engine.setCrossfade(10)
    engine.playQueue(album)
    await settle()
    deckOf('a').become(100)
    deckOf('a').reach(85)
    await settle()
    deckOf('b').become(100)
    deckOf('a').reach(91)
    expect(current(engine)).toBe('b')

    engine.previous()
    await settle()
    expect(current(engine)).toBe('a')
    expect(deckOf('a').currentTime).toBe(0)
  })

  it('crossfades by overlapping the two decks', async () => {
    const setup              = setUp()
    const { engine, deckOf } = setup
    engine.setCrossfade(6)
    await playing(setup)

    deckOf('a').reach(90)
    await settle()
    deckOf('b').become(100)
    deckOf('a').reach(94)
    await settle()

    expect(current(engine)).toBe('b')
    expect(deckOf('a').paused).toBe(false)
    expect(deckOf('b').paused).toBe(false)
  })

  it('never fades away more than a third of a short track', async () => {
    const setup              = setUp()
    const { engine, deckOf } = setup
    engine.setCrossfade(12)
    await playing(setup, 9)
    deckOf('a').reach(1)
    await settle()
    deckOf('b').become(9)

    deckOf('a').reach(5)
    expect(current(engine)).toBe('a')
    deckOf('a').reach(6.1)
    expect(current(engine)).toBe('b')
  })
})

describe('a track that will not play', () => {
  it('is reported once and skipped', async () => {
    const { engine, onFailure, deckOf } = setUp()
    engine.playQueue(album)
    await settle()

    deckOf('a').fire('error')
    await settle()

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(a, expect.any(String))
    expect(current(engine)).toBe('b')
  })

  it.each([
    [ 'there is no file', async () => {
      throw new TypeError('Failed to fetch')
    }, 'its file could not be read' ],
    [ 'the file is not one it can decode', async () =>
      new Response('x'), 'its format is not one this app can play' ],
  ])('says why, when %s', async (_case, fetchFile, reason) => {
    vi.stubGlobal('fetch', fetchFile)

    const { engine, onFailure, deckOf } = setUp()
    engine.play(a)
    await settle()
    deckOf('a').fire('error')
    await settle()

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(a, reason)
  })

  it('gives up on a long queue whose drive is gone, and starts afresh when asked', async () => {
    const onGiveUp              = vi.fn()
    const { engine, onFailure } = setUp(async () => {
      throw new Error('gone')
    }, onGiveUp)
    engine.playQueue(Array.from({ length: 500 }, (_, i) =>
      makeTrack({ id: `${i}` })))
    await vi.advanceTimersByTimeAsync(1000)

    expect(onFailure).toHaveBeenCalledTimes(5)
    expect(onGiveUp).toHaveBeenCalledExactlyOnceWith(5)
    expect(engine.getState().isPlaying).toBe(false)

    engine.next()
    await vi.advanceTimersByTimeAsync(1000)
    expect(onGiveUp).toHaveBeenCalledTimes(2)

    engine.jumpTo('7')
    await vi.advanceTimersByTimeAsync(1000)
    expect(onGiveUp).toHaveBeenCalledTimes(3)
    expect(onGiveUp).toHaveBeenLastCalledWith(5)
  })

  it('does not spin on a queue where nothing plays', async () => {
    const { engine, onFailure } = setUp(async () => {
      throw new Error('gone')
    })
    engine.setRepeat('all')
    engine.playQueue(album)
    await vi.advanceTimersByTimeAsync(1000)

    expect(onFailure).toHaveBeenCalledTimes(3)
    expect(onFailure).toHaveBeenCalledWith(a, 'gone')
    expect(engine.getState()).toMatchObject({ isPlaying: false, isLoading: false })
  })
})

describe('the transport', () => {
  it('pauses and resumes where it was', async () => {
    const { engine, deckOf } = setUp()
    engine.play(a)
    await settle()

    deckOf('a').currentTime = 12.3
    engine.toggle()
    expect(engine.getState().isPlaying).toBe(false)
    expect(engine.getTime()).toBe(12.3)
    expect(deckOf('a').paused).toBe(true)

    engine.toggle()
    await settle()
    expect(engine.getState().isPlaying).toBe(true)
    expect(deckOf('a').load).not.toHaveBeenCalled()
  })

  it('can be got ready ahead of time, without a sound', async () => {
    const { engine } = setUp()
    await Promise.all([ engine.prepare(), engine.prepare() ])
    expect(audioContexts).toHaveLength(1)
    expect(audioContexts[0]?.state).toBe('suspended')

    engine.play(a)
    await settle()
    expect(audioContexts).toHaveLength(1)
    expect(audioContexts[0]?.state).toBe('running')
  })

  it('gives the sound card back once a pause has lasted', async () => {
    const { engine } = setUp()
    engine.play(a)
    await settle()
    engine.pause()

    const [ context ] = audioContexts

    expect(context?.state).toBe('running')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(context?.state).toBe('suspended')

    engine.resume()
    await settle()
    expect(context?.state).toBe('running')
  })

  it('restarts the track, or goes back, depending on how far in it is', async () => {
    const { engine, deckOf } = setUp()
    engine.playQueue(album, 1)
    await settle()
    deckOf('b').become(100)
    deckOf('b').reach(30)

    engine.previous()
    expect(current(engine)).toBe('b')
    expect(engine.getTime()).toBe(0)

    engine.previous()
    await settle()
    expect(current(engine)).toBe('a')
  })

  it('stays paused when paused before the file has opened', async () => {
    const { engine, deckOf } = setUp()
    engine.play(a)
    engine.pause()
    await settle()

    expect(deckOf('a').play).not.toHaveBeenCalled()
    expect(engine.getState().isPlaying).toBe(false)

    engine.resume()
    await settle()
    expect(deckOf('a').play).toHaveBeenCalledOnce()
  })

  /* An element announces its position while opening, and until then that is 0. */
  it('holds on to a jump made before the file has opened', async () => {
    const { engine, deckOf } = setUp()
    engine.play(a)
    await settle()
    engine.seek(30)
    engine.seek(40)
    deckOf('a').fire('timeupdate')
    expect(engine.getTime()).toBe(40)

    deckOf('a').become(100)
    expect(deckOf('a').currentTime).toBe(40)
    deckOf('a').reach(41)
    expect(engine.getTime()).toBe(41)
  })

  it('keeps seeks inside the track and announces them', async () => {
    const { engine, deckOf } = setUp()
    const onSeek             = vi.fn()
    engine.subscribeSeek(onSeek)
    engine.play(a)
    await settle()
    deckOf('a').become(100)

    engine.seek(500)
    expect(deckOf('a').currentTime).toBe(100)
    engine.seekBy(-30)
    expect(engine.getTime()).toBe(70)
    engine.seekBy(-300)
    expect(engine.getTime()).toBe(0)
    expect(onSeek).toHaveBeenCalledTimes(3)
  })
})

describe('practising', () => {
  // Playing `a`, 100 s long and `at` seconds in.
  async function practising (at = 0) {
    const setup = setUp()
    setup.engine.playQueue(album)
    await settle()
    setup.deckOf('a').become(100)
    setup.deckOf('a').reach(at)
    return { ...setup, audio: setup.deckOf('a') }
  }

  it('changes speed in whole notches, for this track and the ones after it', async () => {
    const { engine, audio } = await practising()
    engine.setRate(0.8)
    expect(engine.getState().rate).toBe(0.8)
    expect(audio).toMatchObject({ playbackRate: 0.8, defaultPlaybackRate: 0.8 })

    for (let step = 0; step < 4; step++)
      engine.setRate(engine.getState().rate + RATE_STEP)
    expect(engine.getState().rate).toBe(1)

    engine.setRate(9)
    expect(engine.getState().rate).toBe(RATE_BOUNDS.max)
    expect(audioElements.map(element =>
      element.playbackRate)).toEqual([ RATE_BOUNDS.max, RATE_BOUNDS.max ])
  })

  it('reckons the end of the track at the speed it is playing at', async () => {
    const { engine, audio, deckOf } = await practising(90)
    deckOf('b').become(100)
    engine.setRate(0.5)
    audio.reach(99.8)
    vi.advanceTimersByTime(300)
    expect(engine.getState().currentTrack?.id).toBe('a')
    vi.advanceTimersByTime(200)
    expect(engine.getState().currentTrack?.id).toBe('b')
  })

  it('goes round between two marks until the third', async () => {
    const { engine, audio } = await practising(10)
    engine.markLoop()
    expect(engine.getState().loop).toEqual({ start: 10, end: null })

    audio.reach(20)
    engine.markLoop()
    expect(engine.getState().loop).toEqual({ start: 10, end: 20 })
    expect(audio.currentTime).toBe(10)

    audio.reach(19.9)
    vi.advanceTimersByTime(150)
    expect(audio.currentTime).toBe(10)

    engine.markLoop()
    expect(engine.getState().loop).toBeNull()
  })

  it('takes the marks in either order, and two in one place as none', async () => {
    const { engine, audio } = await practising(20)
    engine.markLoop()
    audio.reach(10)
    engine.markLoop()
    expect(engine.getState().loop).toEqual({ start: 10, end: 20 })

    engine.markLoop()
    engine.markLoop()
    engine.markLoop()
    expect(engine.getState().loop).toBeNull()
  })

  it('loops right up to the end of the file', async () => {
    const { engine, audio } = await practising(90)
    engine.markLoop()
    audio.reach(100)
    engine.markLoop()
    audio.finish()
    expect(engine.getState()).toMatchObject({ currentTrack: { id: 'a' }, isPlaying: true })
    expect(audio.currentTime).toBe(90)
  })

  it('is over when one goes elsewhere', async () => {
    const { engine, audio } = await practising(10)
    engine.markLoop()
    audio.reach(20)
    engine.markLoop()
    engine.seek(15)
    expect(engine.getState().loop).not.toBeNull()
    engine.seek(50)
    expect(engine.getState().loop).toBeNull()

    engine.markLoop()
    engine.next()
    expect(engine.getState().loop).toBeNull()
  })
})

describe('turning in', () => {
  const MINUTE = 60_000

  /** The gain everything goes through last, if it was made to go down. */
  const fades = () =>
    (audioContexts[0]?.gains ?? []).filter(({ gain }) =>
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

describe('the output', () => {
  it('is the one that was chosen from the first sound on, and can be changed', async () => {
    const { engine } = setUp()
    engine.setOutput('headphones')
    engine.play(a)
    await settle()
    expect(audioContexts[0]?.sinkId).toBe('headphones')

    engine.setOutput('')
    expect(audioContexts[0]?.sinkId).toBe('')
  })
})

describe('the queue', () => {
  it('starts playing when something is queued on silence', async () => {
    const { engine } = setUp()
    engine.enqueue([ b, c ])
    await settle()

    expect(current(engine)).toBe('b')
    expect(idsOf(engine.getState().queue)).toEqual([ 'b', 'c' ])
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

describe('sound', () => {
  it('sets the output gain, squared, and keeps it across the first play', async () => {
    const { engine } = setUp()
    engine.setVolume(0.5)
    engine.play(a)
    await settle()

    const gains = audioContexts[0]?.gains ?? []
    expect(gains.some(({ gain }) =>
      gain.value === 0.25)).toBe(true)

    engine.setVolume(2)
    expect(gains.some(({ gain }) =>
      gain.setTargetAtTime.mock.lastCall?.[0] === 1)).toBe(true)
  })

  describe('evened out', () => {
    // Every level the context's gain nodes were last told to be at.
    const levels = () =>
      (audioContexts[0]?.gains ?? []).map(({ gain }) =>
        (gain.setTargetAtTime.mock.lastCall ?? gain.setValueAtTime.mock.lastCall)?.[0] as number)

    async function playing () {
      const setup = setUp()
      setup.engine.playQueue(album)
      await settle()
      return setup.engine
    }

    it('turns a track down as soon as its gain is known, if that was asked for', async () => {
      const engine = await playing()
      engine.learnGain('a', -20)
      expect(levels()).not.toContain(0.1)

      engine.setEvenVolume(true)
      expect(levels()).toContain(0.1)

      engine.setEvenVolume(false)
      expect(levels()).not.toContain(0.1)
    })

    it('starts the next one at its own level', async () => {
      const engine = await playing()
      engine.setEvenVolume(true)
      engine.learnGain('b', -20)
      expect(levels()).not.toContain(0.1)

      for (const { gain } of audioContexts[0]?.gains ?? [])
        gain.setTargetAtTime.mockClear()
      engine.next()
      await settle()
      expect(levels()).toContain(0.1)
    })
  })
})
