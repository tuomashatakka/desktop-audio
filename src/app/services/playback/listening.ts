/** This much of a track makes it one that was listened to… */
const ENOUGH_SHARE = 0.5

/** …or this many seconds, for one that is very long. */
const ENOUGH_S = 240

/**
 * Follows how much of a track has really been heard, wherever in it that was: skipping
 * ahead to the end is not listening to it, and hearing one part ten times over is.
 */
export class Listening {
  private heard = 0
  private position = 0
  private isCounted = false

  /** A track starts, or the same one all over again. */
  begin (position = 0): void {
    this.heard     = 0
    this.position  = position
    this.isCounted = false
  }

  /** The position was changed, which takes none of the track. */
  jumpTo (position: number): void {
    this.position = position
  }

  /** @returns Whether that was enough of it: `true` once each time it is played. */
  reach (position: number, duration: number): boolean {
    // Back without a jump: it is on repeat, and has begun once more.
    if (position < this.position)
      this.begin()

    this.heard   += position - this.position
    this.position = position
    if (this.isCounted || !(this.heard >= Math.min(duration * ENOUGH_SHARE, ENOUGH_S)))
      return false

    this.isCounted = true
    return true
  }
}
