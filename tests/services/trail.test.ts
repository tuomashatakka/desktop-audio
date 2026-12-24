import { describe, expect, it } from 'vitest'
import { goBack, goForward, startAt, visit } from '../../src/app/services/trail'
import type { Trail } from '../../src/app/services/trail'


const home = startAt<Place>({ name: 'home' })

type Place = { readonly name: string }

const goTo = (trail: Trail<Place>, ...names: readonly string[]) =>
  names.reduce((sofar, name) =>
    visit(sofar, { name }), trail)

const at = (trail: Trail<Place>) =>
  trail.here.place.name

describe('trail', () => {
  it('goes back the way one came, and forward again', () => {
    const there = goTo(home, 'folder', 'album')
    const back  = goBack(goBack(there))

    expect(at(back)).toBe('home')
    expect(at(goForward(back))).toBe('folder')
    expect(goForward(goForward(back))).toEqual(there)
  })

  it('stays put at either end', () => {
    expect(goBack(home)).toBe(home)
    expect(goForward(home)).toBe(home)
  })

  it('is not somewhere new where one already is', () => {
    const there = goTo(home, 'folder')
    expect(goTo(there, 'folder')).toBe(there)
  })

  it('forgets what was ahead once one turns off elsewhere', () => {
    const elsewhere = goTo(goBack(goTo(home, 'folder')), 'playlist')
    expect(elsewhere.future).toEqual([])
    expect(at(goBack(elsewhere))).toBe('home')
  })

  it('tells one stay from another at the same place, and knows an old one again', () => {
    const twice = goTo(home, 'folder', 'album', 'folder')
    const ids   = [ ...twice.past, twice.here ].map(({ id }) =>
      id)
    expect(new Set(ids).size).toBe(4)
    expect(goBack(goBack(twice)).here.id).toBe(ids[1])

    // One that is no longer to be reached does not share its number with the next either.
    expect(goTo(goBack(goBack(twice)), 'playlist').here.id).toBeGreaterThan(Math.max(...ids))
  })

  it('does not grow for ever', () => {
    const far = goTo(home, ...Array.from({ length: 300 }, (_, i) =>
      `place ${i}`))
    expect(far.past).toHaveLength(100)
  })
})
