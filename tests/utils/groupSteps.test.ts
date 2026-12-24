import { describe, expect, it } from 'vitest'
import type { Track } from '../../src/app/services/types'
import { groupSteps } from '../../src/app/utils/grouping'
import { idsOf, makeTrack } from '../helpers/fixtures'


const COUNT = 5000

/** Tracks that keep count of how often they have been looked at. */
function watch (tracks: readonly Track[]) {
  const seen = { looks: 0 }

  return { seen,
    watched: tracks.map(track =>
      new Proxy(track, { get: (target, key) => {
        seen.looks++
        return Reflect.get(target, key) as unknown
      } })) }
}

describe('groupSteps', () => {
  // Without tags everybody is the same unknown artist, and that is one group of all there is.
  it('puts one very long group in order a little at a time', () => {
    const { seen, watched } = watch(Array.from({ length: COUNT }, (_, i) =>
      makeTrack({ id: `${i * 7919 % COUNT}`, title: `${i * 7919 % COUNT}`, album: 'Unknown', albumArtist: undefined })))
    const steps = groupSteps(watched, 'artist')

    let most = 0
    let step = steps.next()
    for (; !step.done; step = steps.next()) {
      most       = Math.max(most, seen.looks)
      seen.looks = 0
    }

    expect(step.value).toHaveLength(1)
    expect(idsOf(step.value[0]!.tracks).slice(0, 3)).toEqual([ '0', '1', '2' ])
    // Sorting it in one go takes several hundred thousand.
    expect(Math.max(most, seen.looks)).toBeLessThan(150_000)
  })
})
