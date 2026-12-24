import { describe, expect, it } from 'vitest'
import { layoutTracks } from '../../src/app/utils/trackLayout'


const METRICS = { rowHeight: 10, headingHeight: 50, collapsedHeight: 20, leastHeight: 0, gap: 5 }

// 0–80: heading, three rows · 85–105: collapsed · 110–180: heading, two rows
const layout = layoutTracks([
  { rows: 3, collapsed: false },
  { rows: 9, collapsed: true },
  { rows: 2, collapsed: false },
], METRICS)

describe('layoutTracks', () => {
  it('stacks sections with a gap between them and none after the last', () => {
    expect(layout.section(0)).toEqual({ top: 0, height: 80 })
    expect(layout.section(1)).toEqual({ top: 85, height: 20 })
    expect(layout.section(2)).toEqual({ top: 110, height: 70 })
    expect(layout.height).toBe(180)
    expect(layout.rowTop(2, 1)).toBe(170)
  })

  it('finds the sections a window touches', () => {
    expect(layout.sectionsIn(0, 80)).toEqual({ start: 0, end: 1 })
    expect(layout.sectionsIn(70, 120)).toEqual({ start: 0, end: 3 })
    expect(layout.sectionsIn(150, 900)).toEqual({ start: 2, end: 3 })
  })

  it('finds the rows of one section it touches, partly visible ones included', () => {
    expect(layout.rowsIn(0, 0, 1000)).toEqual({ start: 0, end: 3 })
    expect(layout.rowsIn(0, 55, 65)).toEqual({ start: 0, end: 2 })
    expect(layout.rowsIn(1, 0, 1000)).toEqual({ start: 0, end: 0 })
  })

  it('gives an open section the room it needs, however few rows it has', () => {
    const roomy = layoutTracks([{ rows: 1, collapsed: false }, { rows: 1, collapsed: true }, { rows: 9, collapsed: false }],
                               { ...METRICS, leastHeight: 100 })
    expect([ 0, 1, 2 ].map(index =>
      roomy.section(index).height)).toEqual([ 100, 20, 140 ])
  })

  it('has nothing to show for nothing', () => {
    const empty = layoutTracks([], METRICS)
    expect(empty.height).toBe(0)
    expect(empty.sectionsIn(0, 100)).toEqual({ start: 0, end: 0 })
  })

  /* The whole point: what is mounted does not grow with the library. */
  it('mounts the same handful of rows out of a hundred thousand', () => {
    const flat = layoutTracks([{ rows: 100_000, collapsed: false }], { ...METRICS, headingHeight: 0 })
    expect(flat.rowsIn(0, 500_000, 500_600)).toEqual({ start: 50_000, end: 50_060 })
  })
})
