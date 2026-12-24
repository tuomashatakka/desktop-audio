/**
 * Where everything in the track table is, worked out rather than measured.
 *
 * Rows are one height and headings another, so the position of any row in a
 * library of any size is arithmetic — which is what lets the table mount only
 * what is on screen, grouped or not. A flat list is one section with no
 * heading; that is the whole difference between the two.
 */

/** One group's shape: how many rows it has, and whether they are showing. */
export interface SectionShape {
  readonly rows:      number
  readonly collapsed: boolean
}

export interface LayoutMetrics {
  readonly rowHeight:       number
  readonly headingHeight:   number
  readonly collapsedHeight: number

  /** Of an open section, however few rows it has: there may be more to it than those. */
  readonly leastHeight: number

  /** Space between one section and the next. */
  readonly gap: number
}

/** A half-open run of indices: `[start, end)`. */
export interface Span {
  readonly start: number
  readonly end:   number
}

export interface TrackLayout {
  readonly height: number

  /** Top and height of one section, heading included. */
  readonly section: (index: number) => { readonly top: number; readonly height: number }

  /** Sections touching the vertical window `[from, to)`. */
  readonly sectionsIn: (from: number, to: number) => Span

  /** Rows of one section touching that window. */
  readonly rowsIn: (section: number, from: number, to: number) => Span

  /** Top of one row, measured from the top of the table's body. */
  readonly rowTop: (section: number, row: number) => number
}

/** Index of the last element of ascending `tops` that is `<= position`. */
export function lastAtOrAbove (tops: ArrayLike<number>, position: number): number {
  let low  = 0
  let high = tops.length - 1

  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((tops[middle] ?? 0) <= position)
      low = middle
    else
      high = middle - 1
  }
  return low
}

export function layoutTracks (sections: readonly SectionShape[], metrics: LayoutMetrics): TrackLayout {
  const { rowHeight, headingHeight, collapsedHeight, leastHeight, gap } = metrics

  const heights = Float64Array.from(sections, ({ rows, collapsed }) =>
    collapsed ? collapsedHeight : Math.max(leastHeight, headingHeight + rows * rowHeight))
  const tops = new Float64Array(sections.length)

  let height = 0
  for (const [ i, sectionHeight ] of heights.entries()) {
    tops[i] = height
    height += sectionHeight + (i < sections.length - 1 ? gap : 0)
  }

  const rowTop = (section: number, row: number) =>
    (tops[section] ?? 0) + headingHeight + row * rowHeight

  return {
    height,
    rowTop,

    section: index =>
      ({ top: tops[index] ?? 0, height: heights[index] ?? 0 }),

    sectionsIn: (from, to) =>
      sections.length === 0 || to <= 0
        ? { start: 0, end: 0 }
        : { start: lastAtOrAbove(tops, from), end: lastAtOrAbove(tops, to - 1) + 1 },

    rowsIn: (index, from, to) => {
      const { rows, collapsed } = sections[index] ?? { rows: 0, collapsed: true }
      if (collapsed)
        return { start: 0, end: 0 }

      const top   = rowTop(index, 0)
      const clamp = (row: number) =>
        Math.max(0, Math.min(rows, row))

      return {
        start: clamp(Math.floor((from - top) / rowHeight)),
        end:   clamp(Math.ceil((to - top) / rowHeight)),
      }
    },
  }
}
