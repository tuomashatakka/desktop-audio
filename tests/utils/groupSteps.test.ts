import { describe, expect, it } from 'vitest'
import type { Track } from '../../src/app/services/types'
import { groupSteps } from '../../src/app/utils/grouping'
import type { Grouping } from '../../src/app/contexts'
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

/** The most that is looked at between two offers to stop. */
function longestStep (tracks: readonly Track[], grouping: Grouping) {
  const { seen, watched } = watch(tracks)
  const steps             = groupSteps(watched, grouping)

  let most = 0
  let step = steps.next()
  for (; !step.done; step = steps.next()) {
    most       = Math.max(most, seen.looks)
    seen.looks = 0
  }
  return { most: Math.max(most, seen.looks), groups: step.value }
}

/** Every track once, in no order at all, in so many groups. */
const mixedUp = (groups: number) =>
  Array.from({ length: COUNT }, (_, i) =>
    i * 7919 % COUNT).map(i =>
    makeTrack({ id: `${i}`, title: `${i}`, album: 'Unknown', artist: `Artist ${i % groups}`, albumArtist: undefined, path: `/music/${i % groups}/${i}.mp3` }))

describe('groupSteps', () => {
  // Without tags everybody is the same unknown artist, and that is one group of all there is.
  it('puts one very long group in order a little at a time', () => {
    const { most, groups } = longestStep(mixedUp(1), 'artist')

    expect(groups).toHaveLength(1)
    expect(idsOf(groups[0]!.tracks).slice(0, 3)).toEqual([ '0', '1', '2' ])
    // Sorting it in one go takes several hundred thousand.
    expect(most).toBeLessThan(150_000)
  })

  it.each([ 'artist', 'path' ] as const)('and any number of shorter ones, by %s', grouping => {
    for (const count of [ 20, 50, 250 ]) {
      const { most, groups } = longestStep(mixedUp(count), grouping)
      expect(groups).toHaveLength(count)
      expect(most, `${count} groups`).toBeLessThan(60_000)
    }
  })
})
