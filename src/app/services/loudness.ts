/**
 * How loud a recording sounds, by ITU-R BS.1770 — what broadcasters and
 * streaming services level by.
 *
 * Peak level says little about it: a sixties folk record and a modern master can
 * share one and be ten decibels apart to the ear. This weighs frequencies the
 * way a head does, averages over the passages that carry the music, and leaves
 * out the pauses between them.
 */

/** Where every track is brought to, in LUFS. What streaming services settled on. */
const TARGET_LUFS = -14

/** Loudness is judged over 400 ms at a time, moving on by a quarter of that. */
const STEP_S           = 0.1
const STEPS_PER_WINDOW = 4

/** Quieter than this is silence, and this far below the average is a pause. */
const SILENCE_LUFS = -70
const PAUSE_LU     = 10

/** A second-order filter's coefficients, `a0` divided out. */
interface Biquad {
  readonly b0: number
  readonly b1: number
  readonly b2: number
  readonly a1: number
  readonly a2: number
}

/** One channel, weighted: feed it samples, get energy. */
class ChannelMeter {
  private readonly head: Biquad
  private readonly bass: Biquad

  // Two samples of memory per filter, in transposed direct form.
  private h1 = 0
  private h2 = 0
  private l1 = 0
  private l2 = 0

  constructor (sampleRate: number) {
    this.head = headFilter(sampleRate)
    this.bass = bassFilter(sampleRate)
  }

  /** Energy of `samples[from…to)` after weighting. */
  energy (samples: Float32Array, from: number, to: number): number {
    const { head, bass } = this
    let sum              = 0

    for (let i = from; i < to; i++) {
      const input  = samples[i]!
      const lifted = head.b0 * input + this.h1
      this.h1      = head.b1 * input - head.a1 * lifted + this.h2
      this.h2      = head.b2 * input - head.a2 * lifted

      const heard = bass.b0 * lifted + this.l1
      this.l1     = bass.b1 * lifted - bass.a1 * heard + this.l2
      this.l2     = bass.b2 * lifted - bass.a2 * heard

      sum += heard * heard
    }
    return sum
  }
}

/** Takes a recording a block at a time, and says what it adds up to. */
export class LoudnessMeter {
  private channels: ChannelMeter[] = []
  private sampleRate = 0

  /** Mean energy of each finished step, all channels together. */
  private readonly steps: number[] = []
  private stepEnergy = 0
  private stepFilled = 0
  private peak = 0

  private finishStep (): void {
    // One channel comes out of both speakers.
    const speakers = this.channels.length === 1 ? 2 : 1

    this.steps.push(this.stepEnergy * speakers / this.stepFilled)
    this.stepEnergy = 0
    this.stepFilled = 0
  }

  add (planes: readonly Float32Array[], sampleRate: number): void {
    if (this.channels.length !== planes.length || this.sampleRate !== sampleRate) {
      this.channels   = planes.map(() =>
        new ChannelMeter(sampleRate))
      this.sampleRate = sampleRate
    }

    const length     = planes[0]?.length ?? 0
    const stepLength = Math.round(STEP_S * sampleRate)

    for (let from = 0; from < length;) {
      const to = Math.min(length, from + stepLength - this.stepFilled)
      for (const [ i, channel ] of this.channels.entries())
        this.stepEnergy += channel.energy(planes[i]!, from, to)

      this.stepFilled += to - from
      from             = to
      if (this.stepFilled === stepLength)
        this.finishStep()
    }

    for (const plane of planes)
      for (const sample of plane)
        this.peak = Math.max(this.peak, Math.abs(sample))
  }

  /** Integrated loudness in LUFS; `null` for silence, or next to nothing. */
  read (): number | null {
    const windows = this.steps.slice(STEPS_PER_WINDOW - 1).map((_, i) =>
      mean(this.steps.slice(i, i + STEPS_PER_WINDOW)))
    const audible = windows.filter(energy =>
      energy > energyAt(SILENCE_LUFS))
    if (audible.length === 0)
      return null

    const floor = energyAt(lufs(mean(audible)) - PAUSE_LU)
    return lufs(mean(audible.filter(energy =>
      energy > floor)))
  }

  /**
   * Decibels that bring the recording to the common level.
   *
   * A quiet one is only raised as far as its loudest moment allows: evening
   * things out is not worth distorting them.
   */
  gain (): number {
    const loudness = this.read()
    return loudness === null
      ? 0
      : Math.min(TARGET_LUFS - loudness, -20 * Math.log10(this.peak))
  }
}

const lufs = (energy: number): number =>
  -0.691 + 10 * Math.log10(energy)

const energyAt = (loudness: number): number =>
  10 ** ((loudness + 0.691) / 10)

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) =>
    sum + value, 0) / values.length

/** The head: it shades nothing below about 1.5 kHz and lifts what is above. */
function headFilter (sampleRate: number): Biquad {
  const k  = Math.tan(Math.PI * 1681.974450955533 / sampleRate)
  const q  = 0.7071752369554196
  const vh = 10 ** (3.999843853973347 / 20)
  const vb = vh ** 0.4996667741545416
  const a0 = 1 + k / q + k * k

  return {
    b0: (vh + vb * k / q + k * k) / a0,
    b1: 2 * (k * k - vh) / a0,
    b2: (vh - vb * k / q + k * k) / a0,
    a1: 2 * (k * k - 1) / a0,
    a2: (1 - k / q + k * k) / a0,
  }
}

/** The ear's indifference to the deepest bass. */
function bassFilter (sampleRate: number): Biquad {
  const k  = Math.tan(Math.PI * 38.13547087602444 / sampleRate)
  const q  = 0.5003270373238773
  const a0 = 1 + k / q + k * k

  return { b0: 1, b1: -2, b2: 1, a1: 2 * (k * k - 1) / a0, a2: (1 - k / q + k * k) / a0 }
}
