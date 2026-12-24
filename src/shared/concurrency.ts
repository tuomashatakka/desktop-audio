/**
 * Run `work` over `items`, at most `limit` at a time.
 *
 * Reading tags is mostly waiting on a disk, so overlapping a handful of files
 * is several times faster than taking them in turn — while an unbounded
 * `Promise.all` over a library would open six thousand files at once.
 */
export async function forEachConcurrent<T> (
  items: Iterable<T> | AsyncIterable<T>,
  limit: number,
  work: (item: T) => Promise<void>
): Promise<void> {
  const iterator = Symbol.asyncIterator in items
    ? items[Symbol.asyncIterator]()
    : items[Symbol.iterator]()

  const drain = async () => {
    for (let next = await iterator.next(); !next.done; next = await iterator.next())
      await work(next.value)
  }

  await Promise.all(Array.from({ length: limit }, drain))
}
