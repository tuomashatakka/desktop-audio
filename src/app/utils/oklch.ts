/**
 * Colour the way it is seen: how light, how colourful, and which hue.
 *
 * In OKLCH two colours of one lightness look equally light whatever their hue, which is
 * what makes it possible to say how light an accent should be and mean it.
 */
import type { Rgb } from './color'


/** Colours a screen cannot show give up colourfulness, in this many halvings. */
const GAMUT_STEPS = 12

export interface Oklch {

  /** 0 is black, 1 is white. */
  readonly l: number

  /** 0 is grey; a screen's strongest colours are at about 0.3. */
  readonly c: number

  /** In degrees: 20 is red, 90 yellow, 145 green, 260 blue. */
  readonly h: number
}

const toLinear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

const fromLinear = (c: number): number =>
  255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

export function toOklch ([ red, green, blue ]: Rgb): Oklch {
  const [ r, g, b ] = [ toLinear(red), toLinear(green), toLinear(blue) ]

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(x, y),
    h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360,
  }
}

/** As it comes out, which may be more than a screen can show. */
function unboundedRgb ({ l: lightness, c, h }: Oklch): Rgb {
  const x = c * Math.cos(h * Math.PI / 180)
  const y = c * Math.sin(h * Math.PI / 180)

  const l = (lightness + 0.3963377774 * x + 0.2158037573 * y) ** 3
  const m = (lightness - 0.1055613458 * x - 0.0638541728 * y) ** 3
  const s = (lightness - 0.0894841775 * x - 1.291485548 * y) ** 3

  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}

const isShown = (rgb: Rgb): boolean =>
  rgb.every(channel =>
    channel > -0.5 && channel < 255.5)

/** The nearest there is on a screen: as light and of the same hue, if less colourful. */
export function toRgb (colour: Oklch): Rgb {
  let low  = 0
  let high = colour.c
  let best = unboundedRgb(colour)

  if (!isShown(best))
    for (let i = 0; i < GAMUT_STEPS; i++) {
      const c   = (low + high) / 2
      const rgb = unboundedRgb({ ...colour, c })
      if (isShown(rgb)) {
        low  = c
        best = rgb
      }
      else
        high = c
    }

  const [ r, g, b ] = best
  const bounded     = (channel: number) =>
    Math.max(0, Math.min(255, channel))
  return [ bounded(r), bounded(g), bounded(b) ]
}

/** The shorter way round from one hue to another, in degrees: negative is backwards. */
export function hueBetween (from: number, to: number): number {
  return ((to - from) % 360 + 540) % 360 - 180
}
