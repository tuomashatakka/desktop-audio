/**
 * The colours a page takes on from a cover.
 *
 * What is read off the cover is what it is *about* — which hue, and how colourful — and
 * not the colours themselves. A colour that works on a sleeve is as a rule no good for a
 * button: it is too dark, or mud, or it screams. How light and how strong a colour is to be
 * is decided here, for each hue by itself, by {@link LIGHTS}, {@link INKS} and
 * {@link WASH}.
 *
 * A cover with no colour in it gives none: the page keeps the accent it has.
 */
import { parseColor, toCss } from './color'
import type { Rgb } from './color'
import { hueBetween, toOklch, toRgb } from './oklch'
import type { Oklch } from './oklch'


/** Below this alpha a pixel is transparent enough to ignore. */
const MIN_ALPHA = 128

/** The hues are counted in this many bins. */
const HUE_BINS = 36
const BIN_SIZE = 360 / HUE_BINS

/** Greyer than this has no hue to speak of, whatever the numbers say. */
const MIN_CHROMA = 0.024

/** From here on a cover is as colourful as they come. */
const FULL_CHROMA = 0.13

/** Next to black and to white nobody sees a colour. */
const VISIBLE = { min: 0.12, max: 0.97 } as const

/** So much of a cover has to be of a hue for that to be more than a speck. */
const MIN_SHARE = 0.004

/**
 * What an accent looks like at its best on a dark page, hue by hue, with everything between
 * two of them in between.
 *
 * Yellow and green need light, or they are olive; red and blue need less, or they are pink
 * and baby blue. Brown is what a dark orange looks like, so there is none.
 */
const LIGHTS: readonly Stop[] = [
  { at: 0, l: 0.67, c: 0.19 },
  { at: 22, l: 0.645, c: 0.205 },
  { at: 45, l: 0.74, c: 0.16 },
  { at: 70, l: 0.81, c: 0.14 },
  { at: 95, l: 0.87, c: 0.14 },
  { at: 118, l: 0.89, c: 0.15 },
  { at: 145, l: 0.83, c: 0.15 },
  { at: 172, l: 0.84, c: 0.12 },
  { at: 198, l: 0.82, c: 0.11 },
  { at: 232, l: 0.77, c: 0.12 },
  { at: 262, l: 0.71, c: 0.145 },
  { at: 290, l: 0.71, c: 0.145 },
  { at: 322, l: 0.73, c: 0.165 },
  { at: 345, l: 0.7, c: 0.175 },
  { at: 360, l: 0.67, c: 0.19 },
]

/**
 * And on a light page, where it is ink, and light type can be read on it as well. There is no dark yellow that is not olive: what is
 * on the one side of it turns to gold, and on the other to green, with nothing in between.
 */
const INKS: readonly Stop[] = [
  { at: 0, l: 0.55, c: 0.19 },
  { at: 22, l: 0.56, c: 0.2 },
  { at: 45, h: 40, l: 0.555, c: 0.16 },
  { at: 70, h: 48, l: 0.55, c: 0.14 },
  { at: 102, h: 56, l: 0.545, c: 0.125 },
  { at: 102, h: 140, l: 0.52, c: 0.13 },
  { at: 145, h: 150, l: 0.52, c: 0.125 },
  { at: 172, l: 0.52, c: 0.095 },
  { at: 198, l: 0.525, c: 0.095 },
  { at: 232, l: 0.53, c: 0.12 },
  { at: 262, l: 0.52, c: 0.16 },
  { at: 290, l: 0.52, c: 0.17 },
  { at: 322, l: 0.54, c: 0.18 },
  { at: 345, l: 0.55, c: 0.185 },
  { at: 360, l: 0.55, c: 0.19 },
]

/** A quiet cover gets a quiet accent, but never one as faint as itself. */
const LEAST_ACCENT = 0.68

/** The wash is to tint a dark page, not to paint it. */
const WASH = { lightness: 0.36, chroma: 0.085 } as const

/**
 * Its four colours, as steps away from the hue of the cover, and how light beside the rest.
 * The steps lead away from {@link MUD}, and are small: neighbouring hues go together.
 */
const WASH_STEPS = {
  vibrant: { turn: 0, light: 1 },
  muted:   { turn: 14, light: 0.9 },
  light:   { turn: 28, light: 1.05 },
  dark:    { turn: 42, light: 0.75 },
} as const

/** Dark, this hue looks like dirt, and so does everything that is on its way there. */
const MUD = 100

/** What a second hue has to have going for it to be the accent on a wash of the first. */
const SPOT = { share: 0.02, chroma: 0.11, apart: 80 } as const

/** As colourful as a backdrop may be before it is held back, and how much of the rest it keeps. */
const CALM = { chroma: 0.3, beyond: 0.3 } as const

/** How a hue is best shown, and as which one if not itself. */
interface Stop {
  readonly at: number
  readonly h?: number
  readonly l:  number
  readonly c:  number
}

/** Colour roles taken from a piece of album art. */
export interface ArtPalette {

  /** For buttons and the like, on a dark page and on a light one; `null` for a cover without colour. */
  readonly accent: { readonly onDark: string; readonly onLight: string } | null

  /** The four colours of the wash behind the page. */
  readonly vibrant: string
  readonly muted:   string
  readonly dark:    string
  readonly light:   string

  /** Mean luminance of the whole image, 0–1. Drives the auto-scrim. */
  readonly lum: number
}

/** Everything on the cover that is about one hue. */
interface HueGroup {
  readonly hue: number

  /** How colourful it is, on average, and how much of the cover it is. */
  readonly chroma: number
  readonly share:  number
}

interface Sampling {
  readonly groups: readonly HueGroup[]
  readonly lum:    number
}

const between = (from: number, to: number, way: number): number =>
  from + (to - from) * way

/** Rec. 709 weights, 0–1. */
const luminanceOf = ([ r, g, b ]: Rgb): number =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/** Reads RGBA pixels into the hues there are. */
function sample (pixels: Uint8ClampedArray): Sampling | null {
  // Hues are angles, so what is averaged is where they point.
  const bins = Array.from({ length: HUE_BINS }, () =>
    ({ count: 0, chroma: 0, x: 0, y: 0 }))
  let lum   = 0
  let count = 0

  for (let i = 0; i < pixels.length; i += 4) {
    const [ r = 0, g = 0, b = 0, alpha = 0 ] = pixels.subarray(i, i + 4)
    if (alpha < MIN_ALPHA)
      continue

    const rgb: Rgb    = [ r, g, b ]
    const { l, c, h } = toOklch(rgb)
    lum += luminanceOf(rgb)
    count++

    const bin = bins[Math.floor(h / BIN_SIZE) % HUE_BINS]
    if (!bin || c < MIN_CHROMA || l < VISIBLE.min || l > VISIBLE.max)
      continue
    bin.count++
    bin.chroma += c
    bin.x      += c * Math.cos(h * Math.PI / 180)
    bin.y      += c * Math.sin(h * Math.PI / 180)
  }

  if (count === 0)
    return null

  // With its neighbours, or a hue on the edge between two bins would count half.
  const groups = bins.map((_, i) => {
    const near  = [ i - 1, i, i + 1 ].map(at =>
      bins[(at + HUE_BINS) % HUE_BINS]!)
    const sum = (key: 'count' | 'chroma' | 'x' | 'y') =>
      near.reduce((total, bin) =>
        total + bin[key], 0)

    return {
      hue:    (Math.atan2(sum('y'), sum('x')) * 180 / Math.PI + 360) % 360,
      chroma: sum('chroma') / Math.max(1, sum('count')),
      share:  sum('count') / count,
    }
  })

  return { lum:    lum / count,
    groups: groups.filter(({ share }) =>
      share >= MIN_SHARE) }
}

/** Much of a pale colour and a little of a strong one weigh about the same. */
const weightOf = ({ chroma, share }: HueGroup): number =>
  chroma * Math.sqrt(share)

const heaviest = (groups: readonly HueGroup[]): HueGroup | undefined =>
  groups.toSorted((a, b) =>
    weightOf(b) - weightOf(a))[0]

/** How much of what a hue can be an accent should have, going by the cover. */
const strengthOf = (chroma: number): number =>
  between(LEAST_ACCENT, 1, Math.max(0, Math.min(1, (chroma - MIN_CHROMA) / (FULL_CHROMA - MIN_CHROMA))))

/** The colour a hue is shown as, going by the two stops it is between. */
function shownAs (stops: readonly Stop[], hue: number, strength: number): Oklch {
  const next = Math.max(1, stops.findIndex(({ at }) =>
    at >= hue))
  const from = stops[next - 1]!
  const to   = stops[next]!
  const way  = (hue - from.at) / Math.max(1, to.at - from.at)

  return {
    l: between(from.l, to.l, way),
    c: between(from.c, to.c, way) * strength,
    h: between(from.h ?? from.at, to.h ?? to.at, way),
  }
}

const css = (colour: Oklch): string =>
  toCss(toRgb(colour))

/** The palette of RGBA `pixels`, or `null` when none of them are opaque. */
export function paletteOf (pixels: Uint8ClampedArray): ArtPalette | null {
  const sampling = sample(pixels)
  if (!sampling)
    return null

  const { groups, lum } = sampling
  const main            = heaviest(groups)

  // The sun over the sea: a spot of something else is what one would point at.
  const spot = main && heaviest(groups.filter(({ hue, chroma, share }) =>
    share >= SPOT.share && chroma >= Math.max(SPOT.chroma, main.chroma) &&
    Math.abs(hueBetween(main.hue, hue)) >= SPOT.apart))

  const lead   = spot ?? main
  const accent = lead && ((stops: readonly Stop[]) =>
    css(shownAs(stops, lead.hue, strengthOf(lead.chroma))))

  // Where it starts from has to be clear of the mud as well.
  const base = main ? shownAs(INKS, main.hue, 1).h : 0
  const away = hueBetween(MUD, base) < 0 ? -1 : 1
  const wash = ({ turn, light }: typeof WASH_STEPS[keyof typeof WASH_STEPS]) =>
    css({
      l: WASH.lightness * light,
      c: main ? WASH.chroma * strengthOf(main.chroma) : 0,
      h: (base + turn * away + 360) % 360,
    })

  return {
    accent:  accent ? { onDark: accent(LIGHTS), onLight: accent(INKS) } : null,
    vibrant: wash(WASH_STEPS.vibrant),
    muted:   wash(WASH_STEPS.muted),
    dark:    wash(WASH_STEPS.dark),
    light:   wash(WASH_STEPS.light),
    lum,
  }
}

/**
 * Takes the glare out of a picture that is to lie behind things, in place: what is quiet
 * stays as it is, and what is neon becomes a tint of the same hue, as light as it was.
 */
export function calm (pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const [ r = 0, g = 0, b = 0 ] = [ pixels[i], pixels[i + 1], pixels[i + 2] ]

    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255
    if (chroma <= CALM.chroma)
      continue

    const kept = (CALM.chroma + (chroma - CALM.chroma) * CALM.beyond) / chroma
    const grey = r * 0.299 + g * 0.587 + b * 0.114
    for (const [ k, channel ] of [ r, g, b ].entries())
      pixels[i + k] = grey + (channel - grey) * kept
  }
}

/**
 * A palette standing in for artwork there is none of. Its colour comes of a title, which is
 * good enough for a tint and no reason for everything on the page to change colour.
 */
export function flatPalette (colour: string): ArtPalette | null {
  const rgb     = parseColor(colour)
  const palette = rgb && paletteOf(Uint8ClampedArray.from([ ...rgb, 255 ]))
  return palette && { ...palette, accent: null, lum: 0.5 }
}
