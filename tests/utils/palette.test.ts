import { describe, expect, it } from 'vitest'
import { contrastRatio, parseColor } from '../../src/app/utils/color'
import type { Rgb } from '../../src/app/utils/color'
import { hueBetween, toOklch, toRgb } from '../../src/app/utils/oklch'
import { calm, flatPalette, paletteOf } from '../../src/app/utils/palette'
import type { ArtPalette } from '../../src/app/utils/palette'


const DARK_PAGE: Rgb = [ 11, 11, 16 ]

const LIGHT_PAGE: Rgb = [ 240, 240, 240 ]

type Pixel = readonly [ r: number, g: number, b: number, a?: number ]

/** A 32×32 cover, coloured by `at`. */
const cover = (at: (index: number) => Pixel) =>
  Uint8ClampedArray.from(Array.from({ length: 1024 }, (_, i) => {
    const [ r, g, b, a = 255 ] = at(i)
    return [ r, g, b, a ]
  }).flat())

/** One of every hue there is, at whatever lightness and strength a cover may have it. */
const everyCover = () =>
  Array.from({ length: 72 }, (_, i) => i * 5).flatMap(h =>
    [[ 0.25, 0.05 ], [ 0.45, 0.09 ], [ 0.6, 0.2 ], [ 0.9, 0.05 ]].map(([ l = 0, c = 0 ]) => {
      const [ r, g, b ] = toRgb({ l, c, h })
      return { h,
        palette: paletteOf(cover(() =>
          [ r, g, b ])) }
    }))

const washOf = ({ vibrant, muted, dark, light }: ArtPalette) =>
  [ vibrant, muted, dark, light ]

const read = (css: string | undefined) =>
  toOklch(parseColor(css ?? '') ?? [ 0, 0, 0 ])

describe('oklch', () => {
  it('goes there and back', () => {
    for (const rgb of [[ 236, 58, 76 ], [ 0, 229, 209 ], [ 11, 11, 16 ], [ 255, 255, 255 ]] as const)
      for (const [ i, channel ] of toRgb(toOklch(rgb)).entries())
        expect(channel).toBeCloseTo(rgb[i]!, 0)
  })

  it('gives up strength, not hue, for what a screen cannot show', () => {
    const shown = toOklch(toRgb({ l: 0.7, c: 0.4, h: 145 }))
    expect(shown.c).toBeLessThan(0.3)
    expect(Math.abs(hueBetween(shown.h, 145))).toBeLessThan(2)
  })
})

describe('the accent', () => {
  it('can be seen, and is neither mud nor neon, whatever the cover', () => {
    for (const { h, palette } of everyCover()) {
      const { onDark, onLight } = palette?.accent ?? { onDark: '', onLight: '' }
      expect(contrastRatio(parseColor(onDark)!, DARK_PAGE), `${h} on dark`).toBeGreaterThan(4.5)
      expect(contrastRatio(parseColor(onLight)!, LIGHT_PAGE), `${h} on light`).toBeGreaterThan(4)

      // What is written on it: see `--accent-contrast`.
      expect(contrastRatio(parseColor(onLight)!, [ 244, 244, 248 ]), `on ${h}`).toBeGreaterThan(4.5)

      // As much colour as reads as one, and no more than is comfortable.
      expect(read(onDark).c, `${h}`).toBeGreaterThan(0.06)
      expect(read(onDark).c, `${h}`).toBeLessThan(0.215)

      // A dark yellow is olive.
      const olive = Math.abs(hueBetween(105, read(onLight).h)) < 25
      expect(olive, `${h} on light is olive`).toBe(false)
    }
  })

  it('is of the hue of the cover', () => {
    for (const { h, palette } of everyCover())
      expect(Math.abs(hueBetween(h, read(palette?.accent?.onDark).h)), `${h}`).toBeLessThan(8)
  })

  it('is the one thing on a black sleeve that is not', () => {
    const { h } = read(paletteOf(cover(i =>
      i < 12 ? [ 214, 42, 48 ] : [ 10, 10, 12 ]))?.accent?.onDark)
    expect(Math.abs(hueBetween(25, h))).toBeLessThan(12)
  })

  it('is what stands out from the rest, if something does', () => {
    const { h } = read(paletteOf(cover(i =>
      i < 60 ? [ 255, 0, 200 ] : [ 40, 70, 60 ]))?.accent?.onDark)
    expect(Math.abs(hueBetween(340, h))).toBeLessThan(20)
  })

  it('is left to the page when there is no colour on the cover, or no cover', () => {
    expect(paletteOf(cover(i =>
      [ i % 256, i % 256, i % 256 ]))?.accent).toBeNull()
    expect(flatPalette('hsl(300, 65%, 38%)')?.accent).toBeNull()
  })
})

describe('the wash', () => {
  it('is dark, quiet, and of hues that go together, none of them mud', () => {
    for (const { h, palette } of everyCover()) {
      const wash = washOf(palette!).map(read)
      for (const colour of wash) {
        expect(colour.l).toBeLessThan(0.4)
        expect(colour.c).toBeLessThan(0.09)
        expect(Math.abs(hueBetween(100, colour.h)), `${h}`).toBeGreaterThan(30)
      }
      expect(Math.max(...wash.map(colour =>
        Math.abs(hueBetween(wash[0]!.h, colour.h))))).toBeLessThan(50)
    }
  })

  it('is grey for a grey cover', () => {
    for (const colour of washOf(paletteOf(cover(() =>
      [ 128, 128, 128 ]))!))
      expect(read(colour).c).toBeLessThan(0.01)
  })
})

describe('paletteOf', () => {
  it('is nothing when there is nothing to see', () => {
    expect(paletteOf(cover(() =>
      [ 200, 0, 0, 0 ]))).toBeNull()
    expect(flatPalette('no colour')).toBeNull()
  })

  it.each([[ 0, 0 ], [ 255, 1 ]])('says how bright a cover of %d is', (value, lum) => {
    expect(paletteOf(cover(() =>
      [ value, value, value ]))?.lum).toBeCloseTo(lum, 1)
  })
})

describe('calm', () => {
  const calmed = (rgb: Rgb) => {
    const pixels = Uint8ClampedArray.from([ ...rgb, 255 ])
    calm(pixels)
    return [ pixels[0]!, pixels[1]!, pixels[2]! ] as const
  }

  it('leaves alone what is quiet', () => {
    expect(calmed([ 90, 70, 60 ])).toEqual([ 90, 70, 60 ])
    expect(calmed([ 255, 255, 255 ])).toEqual([ 255, 255, 255 ])
  })

  it('makes a tint of what is neon, of the same hue', () => {
    for (const neon of [[ 0, 255, 120 ], [ 255, 0, 200 ], [ 190, 255, 0 ]] as const) {
      const tint = calmed(neon)
      expect(Math.max(...tint) - Math.min(...tint)).toBeLessThan(0.52 * 255)
      expect(tint.indexOf(Math.max(...tint))).toBe(neon.indexOf(255))
      expect(Math.abs(hueBetween(toOklch(neon).h, toOklch(tint).h))).toBeLessThan(15)
    }
  })
})
