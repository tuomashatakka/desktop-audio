/**
 * Drives the page-wide ambient wash — and offers an accent colour — from the
 * current track's album art.
 *
 * Every role is written to the root element as a custom property, all of which
 * are registered with `@property` in tokens.css — that registration is what
 * lets the browser *interpolate* them, so the whole page crossfades between
 * tracks with no JavaScript animating anything.
 *
 * The one thing CSS cannot do here is crossfade a `background-image`, so the
 * blurred-art layer is re-triggered by flipping `data-art-tick` between two
 * values that name two identical keyframes. Still no timers.
 *
 * Note this deliberately does *not* use `track.coverColor` as the primary
 * source — that's a hash of the title, not anything to do with the artwork.
 * It's only the fallback for tracks with no embedded art.
 */
import { useEffect, useState } from 'react'
import { useAudio } from '../contexts'
import { flatPalette, paletteOf } from '../utils/palette'
import type { ArtPalette } from '../utils/palette'
import { useArtwork } from './useArtwork'


/** Edge length of the sampling canvas. 32² pixels is plenty for a wash. */
const SAMPLE_SIZE = 32

/** The role properties, all registered as animatable in tokens.css. */
const ROLE_VARS = {
  vibrant: '--art-vibrant',
  muted:   '--art-muted',
  dark:    '--art-dark',
  light:   '--art-light',
} as const

const LUM_VAR   = '--art-lum'
const IMAGE_VAR = '--art-image'
const TICK_ATTR = 'data-art-tick'

/**
 * A thumbnail's worth of pixels. `createImageBitmap` decodes *and* downscales
 * off the main thread; only the last 32×32 of the work happens here.
 */
async function samplePixels (url: string): Promise<Uint8ClampedArray | null> {
  const image  = await (await fetch(url)).blob()
  const bitmap = await createImageBitmap(image, { resizeWidth: SAMPLE_SIZE, resizeHeight: SAMPLE_SIZE })
  const canvas = new OffscreenCanvas(SAMPLE_SIZE, SAMPLE_SIZE)
  const ctx    = canvas.getContext('2d', { willReadFrequently: true })

  ctx?.drawImage(bitmap, 0, 0)
  bitmap.close()
  return ctx?.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data ?? null
}

/** Colour roles for the image at `url`, or `null` if it can't be read. */
export async function extractPalette (url: string): Promise<ArtPalette | null> {
  try {
    const pixels = await samplePixels(url)
    return pixels && paletteOf(pixels)
  }
  catch {
    return null
  }
}

function writePalette (target: HTMLElement, palette: ArtPalette | null, art: string | undefined): void {
  if (!palette) {
    for (const name of [ ...Object.values(ROLE_VARS), LUM_VAR, IMAGE_VAR ])
      target.style.removeProperty(name)
    target.removeAttribute(TICK_ATTR)
    return
  }

  for (const [ role, name ] of Object.entries(ROLE_VARS))
    target.style.setProperty(name, palette[role as keyof typeof ROLE_VARS])
  target.style.setProperty(LUM_VAR, palette.lum.toFixed(3))

  if (!art) {
    target.style.removeProperty(IMAGE_VAR)
    target.removeAttribute(TICK_ATTR)
    return
  }

  // A custom property change alone won't restart an animation; a changed
  // `animation-name` will, and that's all the two ticks select between.
  target.style.setProperty(IMAGE_VAR, `url("${art}")`)
  target.setAttribute(TICK_ATTR, target.getAttribute(TICK_ATTR) === 'a' ? 'b' : 'a')
}

/**
 * Writes the art-role custom properties for the current track onto `body`, and
 * returns the palette so a single caller can hand it to `useAppearance`.
 *
 * Returning rather than writing `--accent` here is deliberate: two hooks
 * writing the same custom property on the same element is a race whose winner
 * depends on effect ordering. `useAppearance` is the only writer of `--accent`;
 * this hook is the only reader of the artwork. Call this once, near the top of
 * the tree, and pass the result down.
 */
export function useAmbientPalette (): ArtPalette | null {
  const { currentTrack }        = useAudio()
  const art                     = useArtwork(currentTrack?.artId)
  const fallback                = currentTrack?.coverColor
  const [ palette, setPalette ] = useState<ArtPalette | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Samples the artwork on a canvas and writes `--art-*` onto `body`.
  useEffect(() => {
    let live = true

    const apply = (next: ArtPalette | null) => {
      if (!live)
        return
      setPalette(next)
      writePalette(document.body, next, art)
    }

    // No artwork: tint everything with the swatch colour rather than snapping
    // back to the default wash mid-playback.
    const flat = fallback ? flatPalette(fallback) : null

    if (art)
      void extractPalette(art).then(next =>
        apply(next ?? flat))
    else
      apply(flat)

    return () => {
      live = false
    }
  }, [ art, fallback ])

  return palette
}
