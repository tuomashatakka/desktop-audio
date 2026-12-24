/**
 * Colour roles, read off a handful of an image's pixels.
 *
 * Pixels are quantised into buckets, which are then read as *roles* rather than
 * as an ordering: the most saturated populous bucket is `vibrant` (this becomes
 * the accent), the darkest and lightest bracket the wash, and the mean
 * luminance says how bright the cover is so the backdrop can dim itself under a
 * white sleeve.
 */
import { toCss } from './color'
import type { Rgb } from './color'


/** Bits dropped per channel when bucketing — 4 bits leaves 16 levels each. */
const QUANT_SHIFT = 4

/**
 * How many of the most-common buckets the roles are picked from.
 * Too few and a smooth cover yields near-identical colours; too many
 * and rare edge pixels start driving the wash.
 */
const POOL_SIZE = 16

/** Below this alpha a pixel is transparent enough to ignore. */
const MIN_ALPHA = 128

/** Channel offsets within the RGBA sample buffer. */
const ALPHA_OFFSET = 3

/** Bit positions that pack the quantised R/G/B into one bucket key. */
const RED_BUCKET_SHIFT   = 16
const GREEN_BUCKET_SHIFT = 8

/** A colour is only "colourful" enough to lead the palette above this. */
const MIN_SATURATION = 0.15

/** ...and only if at least this many of the pool clear that bar. */
const MIN_COLOURFUL_COUNT = 3

/**
 * Floor on the mid-luminance weighting when scoring `vibrant`. Without it a
 * single near-black but wildly saturated pixel run outscores the colour the
 * sleeve actually reads as.
 */
const LUMA_WEIGHT_FLOOR = 0.25

const CHANNEL_MAX = 255

/** Colour roles read off a piece of album art. */
export interface ArtPalette {

  /** Most saturated populous colour — the one the sleeve reads as. */
  readonly vibrant: string

  /** A second, calmer stop for the wash. */
  readonly muted: string

  /** Darkest sampled colour. */
  readonly dark: string

  /** Lightest sampled colour. */
  readonly light: string

  /** Mean luminance of the whole image, 0–1. Drives the auto-scrim. */
  readonly lum: number
}

interface Bucket {
  count: number
  r:     number
  g:     number
  b:     number
}

interface Sample {
  readonly rgb:   Rgb
  readonly count: number
}

interface Sampling {
  readonly samples: readonly Sample[]
  readonly lum:     number
}

/** Relative luminance (Rec. 709 weights), used to order stops dark → light. */
function luminance ([ r, g, b ]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** HSV saturation, used to prefer colourful buckets over near-greys. */
function saturation ([ r, g, b ]: Rgb): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return max === 0 ? 0 : (max - min) / max
}

/**
 * How strongly a colour should be allowed to lead, weighing how much of the
 * cover it covers against how colourful it is — and discounting colours at
 * either extreme of lightness, which read as shadow or blowout rather than as
 * the record's colour.
 */
function vibrancy (sample: Sample): number {
  const l      = luminance(sample.rgb) / CHANNEL_MAX
  const midish = Math.max(LUMA_WEIGHT_FLOOR, 1 - Math.abs(l - 0.5) * 2)
  return saturation(sample.rgb) * Math.sqrt(sample.count) * midish
}

/** Reads RGBA pixels into quantised buckets plus a luminance mean. */
function bucketise (pixels: Uint8ClampedArray): Sampling {
  const buckets = new Map<number, Bucket>()

  let lumSum  = 0
  let counted = 0

  for (let i = 0; i < pixels.length; i += 4) {
    const [ r = 0, g = 0, b = 0, alpha = 0 ] = pixels.subarray(i, i + ALPHA_OFFSET + 1)
    if (alpha < MIN_ALPHA)
      continue

    const key = r >> QUANT_SHIFT << RED_BUCKET_SHIFT |
      g >> QUANT_SHIFT << GREEN_BUCKET_SHIFT |
      b >> QUANT_SHIFT

    lumSum += luminance([ r, g, b ])
    counted++

    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
    bucket.count++
    bucket.r += r
    bucket.g += g
    bucket.b += b
    buckets.set(key, bucket)
  }

  // Each bucket reports its true average rather than the quantised
  // approximation it was keyed by.
  const samples = [ ...buckets.values() ]
    .sort((a, b) =>
      b.count - a.count)
    .map(({ count, r, g, b }) =>
      ({ count, rgb: [ r / count, g / count, b / count ] as Rgb }))

  return { samples, lum: counted === 0 ? 0 : lumSum / counted / CHANNEL_MAX }
}

/** The palette of RGBA `pixels`, or `null` when none of them are opaque. */
export function paletteOf (pixels: Uint8ClampedArray): ArtPalette | null {
  const { samples, lum } = bucketise(pixels)
  if (samples.length === 0)
    return null

  // Prefer colourful buckets — a wash built from the near-greys in an album
  // cover is just a grey wash. Fall back to the raw ranking if the artwork
  // genuinely is monochrome.
  const colourful = samples.filter(sample =>
    saturation(sample.rgb) > MIN_SATURATION)
  const pool   = (colourful.length >= MIN_COLOURFUL_COUNT ? colourful : samples).slice(0, POOL_SIZE)
  const byLuma = [ ...pool ].sort((a, b) =>
    luminance(a.rgb) - luminance(b.rgb))
  const byVibrancy = [ ...pool ].sort((a, b) =>
    vibrancy(b) - vibrancy(a))

  const css = (sample: Sample | undefined) =>
    toCss((sample ?? samples[0] as Sample).rgb)

  return {
    vibrant: css(byVibrancy[0]),

    // The calmer second stop: the next most vibrant if there is one, otherwise
    // the mid-luminance sample, which on a monochrome cover is all there is.
    muted: css(byVibrancy[1] ?? byLuma[Math.floor(byLuma.length / 2)]),
    dark:  css(byLuma[0]),
    light: css(byLuma.at(-1)),
    lum,
  }
}

/** A palette standing in for artwork we don't have: one colour in every role. */
export function flatPalette (colour: string): ArtPalette {
  return { vibrant: colour, muted: colour, dark: colour, light: colour, lum: 0.5 }
}
