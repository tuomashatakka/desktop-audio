/**
 * Take the entries with `ids` out of a list and put them back, together and in
 * their own order, just before `beforeId` — or at the end for `null`.
 *
 * Dropping a run on one of its own members leaves the list as it was, and
 * returns the very same one.
 */
export function moveBefore<T> (
  items: readonly T[],
  idOf: (item: T) => string,
  ids: ReadonlySet<string>,
  beforeId: string | null
): readonly T[] {
  const moving = items.filter(item =>
    ids.has(idOf(item)))
  if (moving.length === 0 || beforeId !== null && ids.has(beforeId))
    return items

  const rest   = items.filter(item =>
    !ids.has(idOf(item)))
  const target = beforeId === null
    ? rest.length
    : rest.findIndex(item =>
      idOf(item) === beforeId)

  return target < 0 ? items : rest.toSpliced(target, 0, ...moving)
}

/** A list in pieces of up to `size`, in order. */
export function* portionsOf<T> (items: readonly T[], size: number): Generator<readonly T[], void> {
  for (let start = 0; start < items.length; start += size)
    yield items.slice(start, start + size)
}
