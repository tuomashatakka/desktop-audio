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

type IsThere<Place> = (place: Place) => boolean

const always = () =>
  true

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

/**
 * Whatever has gone in the meantime — a playlist that was deleted — is passed by, and
 * forgotten: that includes where one is, which is then not to be come forward to.
 */
export function goBack<Place> (trail: Trail<Place>, isThere: IsThere<Place> = always): Trail<Place> {
  const { past, here, future } = trail
  const left                   = past.filter(({ place }) =>
    isThere(place))
  const next = left.pop()
  return next
    ? { past:   left,
      here:   next,
      future: [ here, ...future ].filter(({ place }) =>
        isThere(place)) }
    : trail
}

export function goForward<Place> (trail: Trail<Place>, isThere: IsThere<Place> = always): Trail<Place> {
  const { past, here, future } = trail
  const [ next, ...ahead ]     = future.filter(({ place }) =>
    isThere(place))
  return next
    ? { past: [ ...past, here ].filter(({ place }) =>
      isThere(place)),
    here:   next,
    future: ahead }
    : trail
}

/** Something to remember by visit, for about as long as there is a way back to it. */
export function byVisit<T> () {
  const remembered = new Map<number, T>()

  return {
    get: (visit: number | undefined): T | undefined =>
      visit === undefined ? undefined : remembered.get(visit),

    set (visit: number | undefined, value: T): void {
      if (visit === undefined)
        return

      // The one that was touched last is the last to go.
      remembered.delete(visit)
      remembered.set(visit, value)
      for (const oldest of remembered.keys())
        if (remembered.size > LONGEST)
          remembered.delete(oldest)
        else
          break
    },
  }
}
