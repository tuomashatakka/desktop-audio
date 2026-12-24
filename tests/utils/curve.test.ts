import { describe, expect, it } from 'vitest'
import { smoothPath } from '../../src/app/utils/curve'


describe('smoothPath', () => {
  it('begins and ends on the points, and passes between the rest', () => {
    expect(smoothPath([ 0, 10, 20, 30 ], [ 0, 8, 0, 4 ])).toBe('M0 0Q10 8 15 4Q20 0 25 2L30 4')
  })

  it('makes do with few of them', () => {
    expect(smoothPath([], [])).toBe('')
    expect(smoothPath([ 1, 2 ], [ 3, 4 ])).toBe('M1 3L2 4')
  })
})
