/** Lines through points, as the `d` of an SVG path. */

const round = (value: number): number =>
  Math.round(value * 10) / 10

/**
 * A line through points that lie close together, without a corner at any of them: it goes
 * from the middle between two to the middle between the next two, bent by the one it passes.
 *
 * Only what has as many points as there are bends to show should be drawn like this. It
 * cuts corners, by a quarter of whatever sticks out.
 */
export function smoothPath (xs: ArrayLike<number>, ys: ArrayLike<number>): string {
  const last = Math.min(xs.length, ys.length) - 1
  if (last < 0)
    return ''

  let path = `M${round(xs[0]!)} ${round(ys[0]!)}`
  for (let i = 1; i < last; i++)
    path += `Q${round(xs[i]!)} ${round(ys[i]!)} ${round((xs[i]! + xs[i + 1]!) / 2)} ${round((ys[i]! + ys[i + 1]!) / 2)}`
  return `${path}L${round(xs[last]!)} ${round(ys[last]!)}`
}
