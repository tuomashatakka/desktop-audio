import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Deck } from '../../../src/app/services/playback/deck'
import { audioContexts, FakeAudioContext } from '../../helpers/fakeAudio'
import type { FakeAudio } from '../../helpers/fakeAudio'
import { handle, hush } from '../../helpers/playing'


/** A deck playing a track of a hundred seconds, ten seconds in. */
async function playing () {
  const context = new FakeAudioContext()
  const deck    = new Deck(() =>
    1)
  deck.connect(context as unknown as AudioContext, {} as AudioNode)

  await deck.load('a', async id =>
    handle(id))

  const audio = deck.audio as unknown as FakeAudio
  audio.become(100)
  await deck.play()
  audio.currentTime = 10

  // The last of a deck's three, which is what everything goes through.
  const { gain } = audioContexts[0]!.gains.at(-1)!
  const isOpen   = () => {
    const [ from ]      = gain.setValueAtTime.mock.lastCall as [ number ]
    const [ to = from ] = gain.linearRampToValueAtTime.mock.lastCall as [ number ] | undefined ?? []
    const isSliding     = (gain.linearRampToValueAtTime.mock.invocationCallOrder.at(-1) ?? 0) >
      gain.setValueAtTime.mock.invocationCallOrder.at(-1)!
    return (isSliding ? to : from) === 1
  }
  return { deck, audio, isOpen }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a deck', () => {
  it('starts a track as it was recorded, and comes back into it by degrees', async () => {
    const { deck, audio, isOpen } = await playing()
    expect(isOpen()).toBe(true)

    deck.pause()
    expect(isOpen()).toBe(false)
    await hush()
    expect(audio.paused).toBe(true)

    void deck.play()
    expect(isOpen()).toBe(true)
  })

  it('is shut around a jump, until it has landed', async () => {
    const { deck, audio, isOpen } = await playing()
    deck.seek(50)
    await hush()
    expect(audio.currentTime).toBe(50)
    expect(isOpen()).toBe(false)

    audio.fire('seeked')
    expect(isOpen()).toBe(true)
  })

  it('makes a jump to the very beginning, whatever it is told meanwhile', async () => {
    const { deck, audio, isOpen } = await playing()
    deck.seek(0)
    deck.pause()
    void deck.play()
    await hush()
    expect(audio).toMatchObject({ currentTime: 0, paused: false })

    audio.fire('seeked')
    expect(isOpen()).toBe(true)
  })

  it('is not left shut when the system had it pause, and somebody has it go on', async () => {
    const { deck, audio, isOpen } = await playing()
    deck.pause()
    audio.pause()
    void deck.play()
    await hush()
    expect(audio.paused).toBe(false)
    expect(isOpen()).toBe(true)
  })

  it('takes the next track while it is still letting go of one', async () => {
    const { deck, audio, isOpen } = await playing()
    deck.leave()
    await deck.load('b', async id =>
      handle(id))
    audio.become(50)
    await deck.play()
    await hush()
    expect(audio).toMatchObject({ src: 'b', paused: false })
    expect(isOpen()).toBe(true)
  })
})
