/** A list in pieces of up to `size`, in order. */
export function* portionsOf<T> (items: readonly T[], size: number): Generator<readonly T[], void> {
  for (let start = 0; start < items.length; start += size)
    yield items.slice(start, start + size)
}
