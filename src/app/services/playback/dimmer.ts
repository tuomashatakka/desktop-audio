/** Longer than what was sent to the speakers takes to come out of them. */
const HUSH_S = 0.5

/** Coming back up when somebody turns out to be awake: quick, but not a jump. */
const RAISE_S = 0.1

/**
 * The very last thing sound goes through, for turning in by. Not the volume's own node:
 * that one is the listener's to move, while this goes down as well.
 */
export class Dimmer {
  readonly input: GainNode

  constructor (private readonly context: AudioContext) {
    this.input = context.createGain()
  }

  private hold (level: number): void {
    const { gain } = this.input
    gain.cancelScheduledValues(0)
    gain.setValueAtTime(level, this.context.currentTime)
  }

  /** Down to nothing, in so many seconds. */
  fade (seconds: number): void {
    const { gain } = this.input
    const now      = this.context.currentTime
    this.hold(gain.value)
    gain.linearRampToValueAtTime(0, now + seconds)
  }

  /** As loud as ever again, from wherever it had got to. */
  raise (): void {
    const { gain } = this.input
    this.hold(gain.value)
    gain.setTargetAtTime(1, this.context.currentTime, RAISE_S / 3)
  }

  /**
   * Not a sound more of what was just paused, and only then as loud as ever. A ramp that
   * is taken away has never been, as far as the browser is concerned, and it seldom is
   * quite over by now: without saying where it had got to, that is back at full volume.
   */
  hush (): void {
    this.hold(0)
    this.input.gain.setValueAtTime(1, this.context.currentTime + HUSH_S)
  }
}
