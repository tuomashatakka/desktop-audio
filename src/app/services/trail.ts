/** Where one has been, to go back to and come forward from again — as in a browser. */

/** Nobody goes back further than this one step at a time. */
const LONGEST = 100

export interface Trail<Place> {
  readonly past: readonly Visit<Place>[]
  readonly here: Visit<Place>

  /** What one went back from, the nearest first. */
  readonly future: readonly Visit<Place>[]
}

export interface Visit<Place> {

  /** Tells one stay at a place from another: that is what was scrolled, not the place. */
  readonly id:    number
  readonly place: Place
}

const isSame = <Place extends object>(a: Place, b: Place): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

export const startAt = <Place>(place: Place): Trail<Place> =>
  ({ past: [], here: { id: 0, place }, future: []})

/** Go somewhere new, which is the end of whatever one had gone back from. */
export function visit<Place extends object> (trail: Trail<Place>, place: Place): Trail<Place> {
  const { past, here, future } = trail
  if (isSame(here.place, place))
    return trail

  const newest = Math.max(here.id, ...future.map(({ id }) =>
    id))
  return { past: [ ...past, here ].slice(-LONGEST), here: { id: newest + 1, place }, future: []}
}

export function goBack<Place> (trail: Trail<Place>): Trail<Place> {
  const here = trail.past.at(-1)
  return here ? { past: trail.past.slice(0, -1), here, future: [ trail.here, ...trail.future ]} : trail
}

export function goForward<Place> (trail: Trail<Place>): Trail<Place> {
  const [ here, ...future ] = trail.future
  return here ? { past: [ ...trail.past, trail.here ], here, future } : trail
}
