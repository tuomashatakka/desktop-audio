/** Turning in: the music goes on for a while, fades and stops. */


/** How long the end takes, so that it wakes nobody. */
export const FADE_S = 20

/** What there is to choose from, in the order one button goes through it. */
export const SLEEP_CHOICES: readonly SleepAfter[] = [ 15, 30, 60, 'track' ]

/** Some minutes, or whatever is left of the track. */
export type SleepAfter = number | 'track'

export interface Sleep {
  readonly after: SleepAfter

  /** When that is, in epoch milliseconds; `null` for the end of the track. */
  readonly at: number | null
}

interface SleepTimerOptions {
  readonly onFade: (seconds: number) => void
  readonly onDue:  () => void
}

export class SleepTimer {
  private timers: readonly ReturnType<typeof setTimeout>[] = []

  constructor (private readonly options: SleepTimerOptions) {}

  /** Start over. The end of a track is for whoever plays it to notice. */
  set (after: SleepAfter | null): Sleep | null {
    this.cancel()
    if (typeof after !== 'number')
      return after && { after, at: null }

    const { onFade, onDue } = this.options
    const wait              = after * 60_000

    this.timers = [
      setTimeout(() =>
        onFade(FADE_S), wait - FADE_S * 1000),
      setTimeout(onDue, wait),
    ]
    return { after, at: Date.now() + wait }
  }

  cancel (): void {
    for (const timer of this.timers)
      clearTimeout(timer)
    this.timers = []
  }
}

/** The choice that follows one; `null` is not to sleep at all. */
export function nextSleep (sleep: Sleep | null): SleepAfter | null {
  return SLEEP_CHOICES[sleep ? SLEEP_CHOICES.indexOf(sleep.after) + 1 : 0] ?? null
}

/** Until it is time, whatever the timers say; for ever, where there is no saying when. */
export function secondsLeft (sleep: Sleep | null): number {
  return sleep?.at ? (sleep.at - Date.now()) / 1000 : Infinity
}

export function isPast (sleep: Sleep | null): boolean {
  return secondsLeft(sleep) < 0
}
