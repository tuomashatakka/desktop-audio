import { describe, expect, it } from 'vitest'
import { DSP_RANGES } from '../../src/app/services/dspChain'
import { EQ_BANDS } from '../../src/app/services/eqBands'
import { EQ_PRESETS } from '../../src/app/services/eqPresets'


const gainsOf = (name: string) =>
  EQ_PRESETS.find(preset =>
    preset.name === name)?.gains ?? []

describe('the presets', () => {
  it('have a gain for every band, on the faders\' own steps, and are all different', () => {
    const { min, max, step } = DSP_RANGES.eqGain

    for (const { name, gains } of EQ_PRESETS) {
      expect(gains, name).toHaveLength(EQ_BANDS.length)
      for (const gain of gains)
        expect(gain >= min && gain <= max && Number.isInteger(gain / step), `${name}: ${gain}`).toBe(true)
    }
    expect(new Set(EQ_PRESETS.map(({ gains }) =>
      JSON.stringify(gains))).size).toBe(EQ_PRESETS.length)
  })

  it('are drawn as told between their points, and level beyond them', () => {
    const [ lowest = 0, , , at80, , at200 = 0, at315 = 0, at500 = 0, at800, ...rest ] = gainsOf('Bass boost')

    expect(lowest).toBeGreaterThan(at200)
    expect(at80).toBeGreaterThan(at200)
    expect(at315).toBeLessThan(at200)
    expect(at315).toBeGreaterThan(at500)
    expect(new Set([ at500, at800, ...rest ]).size).toBe(1)
  })

  it('leave room for what they raise', () => {
    for (const { name, gains } of EQ_PRESETS)
      expect(Math.max(...gains), name).toBeLessThanOrEqual(3.5)
    expect(gainsOf('Flat').every(gain =>
      gain === 0)).toBe(true)
  })
})
