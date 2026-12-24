import { describe, expect, it } from 'vitest'
import { axisFrequency } from '../../src/app/services/eqResponse'
import { SpectrumLine } from '../../src/app/services/spectrumLine'


const POINTS = Array.from({ length: 192 }, (_, i) =>
  axisFrequency(i / 191, 20, 20_000))

const BIN_HZ = 48_000 / 4096

/** What an analyser would say of a sound that is `loudness` at each frequency. */
const read = (loudness: (hz: number) => number) =>
  Array.from(new SpectrumLine(POINTS, BIN_HZ, 2048).read(Uint8Array.from({ length: 2048 }, (_, bin) =>
    255 * loudness(bin * BIN_HZ))))

/** How sharply the line turns at its sharpest: nought for a straight one. */
const sharpest = (line: readonly number[]) =>
  Math.max(...line.slice(1, -1).map((level, i) =>
    Math.abs(line[i]! - 2 * level + line[i + 2]!)))

describe('SpectrumLine', () => {
  it('is level where the sound is', () => {
    for (const level of read(() =>
      0.6))
      expect(level).toBeCloseTo(0.6, 2)
  })

  it('has a tone where it is, however many bins there are to a point', () => {
    for (const tone of [ 60, 440, 9000 ]) {
      const line = read(hz =>
        Math.abs(hz - tone) < BIN_HZ ? 1 : 0)
      const loudest = POINTS[line.indexOf(Math.max(...line))]!
      expect(Math.abs(Math.log2(loudest / tone)), `${tone} Hz`).toBeLessThan(0.15)
    }
  })

  it('has no steps in it, where one bin is an octave wide or where they come by the hundred', () => {
    // Every other bin silent is the worst there is.
    expect(sharpest(read(hz =>
      Math.round(hz / BIN_HZ) % 2))).toBeLessThan(0.1)
  })
})
