import { describe, expect, it } from 'vitest'
import { keepPlace } from '../../src/app/hooks/useScrollAnchor'
import type { Anchored } from '../../src/app/hooks/useScrollAnchor'


const LETTERS = [ 'a', 'b', 'c', 'd' ]

/** A list of equally tall things, each with something to stand in for it. */
const list = (keys: readonly string[], height: number): Anchored =>
  ({
    contents: '',
    layout:   {},
    at:       offset =>
      [ keys[Math.floor(offset / height)] ?? '', 'group' ],
    offsetOf: key =>
      keys.includes(key) ? keys.indexOf(key) * height : undefined,
  })

describe('keepPlace', () => {
  it('follows what was at the top, to the pixel', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x', 'y', ...LETTERS ], 10), 23)).toBe(43)
    expect(keepPlace(list(LETTERS, 10), list(LETTERS, 40), 20)).toBe(80)
  })

  it('makes do with what stands in for it, from its beginning', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x', 'group' ], 10), 23)).toBe(10)
  })

  it('goes to the top when none of it is left', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x' ], 10), 23)).toBe(0)
  })
})
