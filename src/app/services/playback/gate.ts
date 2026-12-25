import { slide } from './slide'


/** Too short to be heard as a fade, and long enough for there not to be a click instead. */
const SLIDE_S = 0.02

/**
 * What sound goes through on its way out of a deck, for whatever happens to it in the
 * middle of a wave: what is cut off there, or begins there, does so with a click.
 */
export class Gate {
  private timer:  ReturnType<typeof setTimeout> | undefined
  readonly input: GainNode

  /** Seconds until it is shut. Sound is made a buffer at a time: until the next one, nothing has happened. */
  readonly lead: number

  constructor (context: AudioContext) {
    this.input = context.createGain()
    this.lead  = SLIDE_S + context.baseLatency
  }

  private cancel (): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  get isClosing (): boolean {
    return this.timer !== undefined
  }

  /** @param from Where it starts from, all the way being 1. Where it is, if that is not said. */
  open (from = this.input.gain.value): void {
    this.cancel()
    slide(this.input, from, 1, from < 1 ? SLIDE_S : 0)
  }

  /** Shut it, and only then do something. Once it is closing, that is what it is closing for. */
  close (then: () => void): void {
    if (this.isClosing)
      return

    slide(this.input, this.input.gain.value, 0, SLIDE_S)
    this.timer = setTimeout(() => {
      this.timer = undefined
      then()
    }, this.lead * 1000)
  }

  /** Shut at once, for before there is anything to be heard. It was closing for nothing. */
  shut (): void {
    this.cancel()
    slide(this.input, 0, 0, 0)
  }
}
