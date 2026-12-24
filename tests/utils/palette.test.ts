import { describe, expect, it } from 'vitest'
import { parseColor } from '../../src/app/utils/color'
import { flatPalette, paletteOf } from '../../src/app/utils/palette'
import type { ArtPalette } from '../../src/app/utils/palette'


type Pixel = readonly [ r: number, g: number, b: number, a?: number ]

/** A 32×32 cover, coloured by `at`. */
const cover = (at: (index: number) => Pixel) =>
  Uint8ClampedArray.from(Array.from({ length: 1024 }, (_, i) => {
    const [ r, g, b, a = 255 ] = at(i)
    return [ r, g, b, a ]
  }).flat())

const rolesOf = ({ vibrant, muted, dark, light }: ArtPalette) =>
  [ vibrant, muted, dark, light ]

describe('paletteOf', () => {
  it('leads with the colour the sleeve reads as, not with its shadows', () => {
    const palette = paletteOf(cover(i =>
      i < 300 ? [ 220, 40, 30 ] : [ 8, 8, 10 ]))

    expect(parseColor(palette?.vibrant ?? '')).toEqual([ 220, 40, 30 ])
    expect(palette?.dark).not.toBe(palette?.vibrant)
  })

  it('is nothing when there is nothing to see', () => {
    expect(paletteOf(cover(() =>
      [ 200, 0, 0, 0 ]))).toBeNull()
  })

  it.each([[ 0, 0 ], [ 255, 1 ]])('says how bright a cover of %d is', (value, lum) => {
    expect(paletteOf(cover(() =>
      [ value, value, value ]))?.lum).toBeCloseTo(lum, 1)
  })

  it('fills every role with a colour CSS can read, even for a grey cover', () => {
    const grey = paletteOf(cover(i =>
      [ i % 256, i % 256, i % 256 ]))
    for (const role of rolesOf(grey ?? flatPalette('')))
      expect(parseColor(role)).not.toBeNull()
    expect(new Set(rolesOf(flatPalette('rgb(1 2 3)'))).size).toBe(1)
  })
})
