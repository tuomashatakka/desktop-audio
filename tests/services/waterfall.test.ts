import { describe, expect, it } from 'vitest'
import { PeakLabels } from '../../src/app/services/peakLabels'
import { BANDS, bandOf, HISTORY, project, VIEW_H, VIEW_W, Waterfall } from '../../src/app/services/waterfall'


const SAMPLE_RATE = 44_100
const FFT_SIZE    = 4096
const BIN_HZ      = SAMPLE_RATE / FFT_SIZE

const silence = new Uint8Array(FFT_SIZE / 2)

/** What an analyser would report for a few steady tones. */
function spectrumOf (...tones: readonly (readonly [ hz: number, level: number ])[]): Uint8Array {
  const bins = new Uint8Array(FFT_SIZE / 2)

  for (const [ hz, level ] of tones) {
    const centre = hz / BIN_HZ
    for (let bin = Math.round(centre) - 3; bin <= Math.round(centre) + 3; bin++)
      bins[bin] = Math.max(bins[bin] ?? 0, Math.round(level * Math.max(0, 1 - Math.abs(bin - centre) / 3)))
  }
  return bins
}

describe('the geometry', () => {
  // The live edge is the nearest thing on screen, with history behind and above.
  it('recedes upward and inward with age', () => {
    for (let age = 1; age < HISTORY; age++) {
      expect(project(age, 0, 0).y).toBeLessThan(project(age - 1, 0, 0).y)
      expect(project(age, 0, 0).x).toBeGreaterThan(project(age - 1, 0, 0).x)
      expect(project(age, BANDS - 1, 0).x).toBeLessThan(project(age - 1, BANDS - 1, 0).x)
    }
  })

  it('stays inside the view, peaks and all', () => {
    for (const age of [ 0, HISTORY - 1 ])
      for (const band of [ 0, BANDS - 1 ]) {
        const { x, y } = project(age, band, 1)
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(VIEW_W)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(VIEW_H)
      }
  })

  it('places an octave the same distance apart in any register', () => {
    expect(bandOf(880) - bandOf(440)).toBeCloseTo(bandOf(220) - bandOf(110), -1)
    expect(bandOf(1)).toBe(0)
    expect(bandOf(96_000)).toBe(BANDS - 1)
  })
})

describe('Waterfall', () => {
  it('puts the newest slice in front and pushes the rest back one', () => {
    const waterfall = new Waterfall(BIN_HZ, FFT_SIZE / 2)
    const band      = bandOf(440)
    waterfall.push(spectrumOf([ 440, 255 ]))

    const heard = waterfall.level(0, band)
    waterfall.push(silence)

    expect(heard).toBeGreaterThan(0.3)
    expect(waterfall.level(1, band)).toBe(heard)
    expect(waterfall.level(0, band)).toBeLessThan(heard)
  })

  it('knows when there is nothing left to see', () => {
    const waterfall = new Waterfall(BIN_HZ, FFT_SIZE / 2)
    expect(waterfall.quiet).toBe(true)

    waterfall.push(spectrumOf([ 440, 255 ]))
    expect(waterfall.quiet).toBe(false)

    for (let i = 0; i < HISTORY * 2; i++)
      waterfall.push(silence)
    expect(waterfall.quiet).toBe(true)
  })
})

describe('PeakLabels', () => {
  const labels = () =>
    new PeakLabels(SAMPLE_RATE, FFT_SIZE)

  const notes = (list: ReturnType<PeakLabels['update']>) =>
    list.map(({ note }) =>
      note)

  it('names the loudest partials, left to right', () => {
    const triad = spectrumOf([ 659.26, 210 ], [ 440, 255 ], [ 554.37, 230 ])
    expect(notes(labels().update(triad, 0))).toEqual([ 'A4', 'C♯5', 'E5' ])
  })

  it('resolves low notes a coarse FFT would smear together', () => {
    expect(notes(labels().update(spectrumOf([ 82.4069, 255 ], [ 123.4708, 220 ]), 0))).toEqual([ 'E2', 'B2' ])
  })

  it('nudges names apart sideways, and only where they would touch', () => {
    const [ a, b, c ] = labels().update(spectrumOf([ 440, 255 ], [ 554.37, 230 ], [ 659.26, 210 ]), 0)
    expect((b?.x ?? 0) - (a?.x ?? 0)).toBeGreaterThanOrEqual(110)
    expect((c?.x ?? 0) - (b?.x ?? 0)).toBeGreaterThanOrEqual(110)

    const [ low, high ] = labels().update(spectrumOf([ 110, 255 ], [ 3520, 240 ]), 0)
    expect(low?.x).toBe(project(0, bandOf(110), 0).x)
    expect(high?.x).toBeCloseTo(project(0, bandOf(3520), 0).x)
  })

  it('keeps the tail inside the right edge', () => {
    const list = labels().update(spectrumOf([ 9000, 255 ], [ 11_000, 250 ], [ 14_000, 245 ]), 0)
    expect(Math.max(...list.map(({ x }) =>
      x))).toBeLessThanOrEqual(VIEW_W)
  })

  it('holds a name after it was last heard, fading, and then drops it', () => {
    const peaks = labels()
    peaks.update(spectrumOf([ 440, 255 ]), 0)

    expect(peaks.update(silence, 1200)).toEqual([ expect.objectContaining({ note: 'A4', fade: 0.5 }) ])
    expect(peaks.update(silence, 3000)).toEqual([])
  })
})
