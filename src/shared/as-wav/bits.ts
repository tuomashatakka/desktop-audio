/** Reads a packet bit by bit, most significant first. Past its end there are only zeros. */
export class BitReader {
  private position = 0

  constructor (private readonly bytes: Uint8Array) {}

  /** The next 25 bits at least, at the top of an integer. */
  private get window (): number {
    const { bytes, position } = this

    const at = position >> 3
    return (bytes[at]! << 24 | bytes[at + 1]! << 16 | bytes[at + 2]! << 8 | bytes[at + 3]!) << (position & 7)
  }

  get ended (): boolean {
    return this.position >= this.bytes.length * 8
  }

  skip (count: number): void {
    this.position += count
  }

  align (): void {
    this.position = this.position + 7 & ~7
  }

  /** Up to 25 of them, without going past them. */
  peek (count: number): number {
    return this.window >>> 32 - count
  }

  /** Up to 32 of them. */
  read (count: number): number {
    if (count === 0)
      return 0
    if (count > 16)
      return (this.read(count - 16) << 16 | this.read(16)) >>> 0

    const value    = this.window >>> 32 - count
    this.position += count
    return value
  }

  readSigned (count: number): number {
    return this.read(count) << 32 - count >> 32 - count
  }

  /** How many ones there are before a zero, which is read as well; no more than `limit`. */
  readOnes (limit: number): number {
    const ones     = Math.min(limit, Math.clz32(~this.window))
    this.position += ones < limit ? ones + 1 : limit
    return ones
  }
}
