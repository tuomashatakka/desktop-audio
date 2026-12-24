/**
 * Where one was in what is too long to hear in one go: an audiobook, a mix, a concert.
 *
 * The queue remembers the place in one track, the one that is playing. This remembers
 * it in each, so that something else can be put on in between.
 */
import { readStoredJson, storeJson } from '../../utils/storage'
import type { Track } from '../types'


const STORAGE_KEY = 'desktop-audio-bookmarks'

/** Shorter than this, one wants to hear it from the start. */
const LONG_S = 20 * 60

/** So close to either end there is nothing to come back for. */
const MARGIN_S = 30

/** The oldest go first. */
const MAX_KEPT = 200

type Listed = Pick<Track, 'id' | 'duration'>

export class Bookmarks {
  // In the order they were left; read when one is first asked for.
  private places: Map<string, number> | null = null

  isOn = true

  private get kept (): Map<string, number> {
    this.places ??= new Map(Object.entries(readStoredJson(STORAGE_KEY) ?? {}).filter((entry): entry is [ string, number ] =>
      typeof entry[1] === 'number'))
    return this.places
  }

  /** Where to start a track, in seconds. */
  placeIn ({ id, duration }: Listed): number {
    return this.isOn && duration >= LONG_S ? this.kept.get(id) ?? 0 : 0
  }

  leave ({ id, duration }: Listed, position: number): void {
    if (duration < LONG_S || !this.isOn)
      return

    this.kept.delete(id)
    if (position > MARGIN_S && position < duration - MARGIN_S)
      this.kept.set(id, Math.floor(position))

    for (const oldest of [ ...this.kept.keys() ].slice(0, -MAX_KEPT))
      this.kept.delete(oldest)
    storeJson(STORAGE_KEY, Object.fromEntries(this.kept))
  }
}
