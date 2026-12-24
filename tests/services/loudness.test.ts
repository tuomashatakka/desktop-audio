import { describe, expect, it } from 'vitest'
import { LoudnessMeter } from '../../src/app/services/loudness'


const RATE = 48_000

const sine = (seconds: number, level: number, frequency = 997, rate = RATE): Float32Array =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) =>
    10 ** (level / 20) * Math.sin(2 * Math.PI * frequency * i / rate))

/** Fed in blocks of an awkward size, as a decoder would. */
function meterOf (planes: readonly Float32Array[], rate = RATE): LoudnessMeter {
  const meter  = new LoudnessMeter()
  const length = planes[0]?.length ?? 0
  for (let from = 0; from < length; from += 1152)
    meter.add(planes.map(plane =>
      plane.subarray(from, from + 1152)), rate)
  return meter
}

const silence = (seconds: number) =>
  new Float32Array(seconds * RATE)

describe('LoudnessMeter', () => {
  // The standard's own reference: a full-scale 997 Hz tone in one of two channels.
  it.each([ 44_100, 48_000, 96_000 ])('agrees with the standard at %i Hz', rate => {
    const tone = sine(5, 0, 997, rate)
    expect(meterOf([ tone, new Float32Array(tone.length) ], rate).read()).toBeCloseTo(-3.01, 1)
    expect(meterOf([ tone, tone ], rate).read()).toBeCloseTo(0, 1)
  })

  // EBU Tech 3341, cases 1 and 3: a steady tone, and quiet stretches either side of one.
  it('leaves out what is far quieter than the rest', () => {
    const steady = sine(20, -23)
    expect(meterOf([ steady, steady ]).read()).toBeCloseTo(-23, 1)

    const uneven = Float32Array.from([ ...sine(10, -36), ...sine(30, -23), ...sine(10, -36) ])
    expect(meterOf([ uneven, uneven ]).read()).toBeCloseTo(-23, 1)
  })

  it('hears less in deep bass than in the middle', () => {
    const level = (frequency: number) =>
      meterOf([ sine(5, -20, frequency), sine(5, -20, frequency) ]).read() ?? 0
    expect(level(30)).toBeLessThan(level(1000) - 3)
  })

  it('counts one channel as coming out of both speakers', () => {
    expect(meterOf([ sine(5, -20) ]).read()).toBeCloseTo(-20, 1)
  })

  it('turns loud recordings down, and quiet ones up as far as they can go', () => {
    expect(meterOf([ sine(5, -4), sine(5, -4) ]).gain()).toBeCloseTo(-10, 1)
    expect(meterOf([ sine(5, -20), sine(5, -20) ]).gain()).toBeCloseTo(6, 1)

    const quiet = sine(5, -30)
    quiet[1000] = 0.9
    expect(meterOf([ quiet, quiet ]).gain()).toBeCloseTo(-20 * Math.log10(0.9), 2)
  })

  it('leaves silence alone', () => {
    expect(meterOf([ silence(5), silence(5) ]).read()).toBeNull()
    expect(meterOf([ silence(5), silence(5) ]).gain()).toBe(0)
    expect(new LoudnessMeter().gain()).toBe(0)
  })
})
