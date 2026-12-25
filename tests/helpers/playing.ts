/** An engine to play a small album with, on elements that go where they are told. */
import { expect, vi } from 'vitest'
import { PlaybackEngine } from '../../src/app/services/playback/engine'
import type { MediaHandle } from '../../src/app/data/DataSource'
import { audioElements } from './fakeAudio'
import type { FakeAudio } from './fakeAudio'
import { makeTrack } from './fixtures'


export const album = [ 'a', 'b', 'c' ].map(id =>
  makeTrack({ id, title: id.toUpperCase(), duration: 100 }))

export const [ a, b, c ] = album as [ typeof album[0], typeof album[0], typeof album[0] ]

export const handle = (url: string): MediaHandle =>
  ({ url, dispose: vi.fn() })

export function setUp (openMedia = async (id: string) =>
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
export const settle = () =>
  vi.advanceTimersByTimeAsync(0)

/** Lets a deck go quiet as well, which is how it stops, jumps or is left. */
export const hush = () =>
  vi.advanceTimersByTimeAsync(50)

export const current = (engine: PlaybackEngine) =>
  engine.getState().currentTrack?.id ?? null
