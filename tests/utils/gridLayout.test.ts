import { describe, expect, it } from 'vitest'
import { layoutGrid } from '../../src/app/utils/gridLayout'


const METRICS = { width: 430, minCardWidth: 100, captionHeight: 50, gap: 10 }

describe('layoutGrid', () => {
  // Four of 100 and three gaps are 430; any wider and the cards share it out.
  it('fits as many as it can and fills the width with them', () => {
    expect(layoutGrid(10, METRICS)).toMatchObject({ columns: 4, cardWidth: 100, cardHeight: 150 })
    expect(layoutGrid(10, { ...METRICS, width: 470 })).toMatchObject({ columns: 4, cardWidth: 110 })
    expect(layoutGrid(10, { ...METRICS, width: 50 })).toMatchObject({ columns: 1, cardWidth: 50 })
  })

  it('places cards row by row, without a gap after the last', () => {
    const grid = layoutGrid(10, METRICS)
    expect(grid.position(5)).toEqual({ x: 110, y: 160 })
    expect(grid.height).toBe(3 * 150 + 2 * 10)
    expect(layoutGrid(0, METRICS).height).toBe(0)
  })

  it('finds whole rows of cards touching a window', () => {
    const grid = layoutGrid(10, METRICS)
    expect(grid.cardsIn(-100, 10)).toEqual({ start: 0, end: 4 })
    expect(grid.cardsIn(155, 200)).toEqual({ start: 4, end: 8 })
    expect(grid.cardsIn(300, 9999)).toEqual({ start: 4, end: 10 })
  })

  it('has somewhere to put a card before anything has been measured', () => {
    expect(layoutGrid(3, { ...METRICS, width: 0 })).toMatchObject({ columns: 1, cardWidth: 100 })
  })
})
