/**
 * What the page makes of a cover beside showing it: colours, and a backdrop.
 *
 * The backdrop is the cover far out of focus, filling a window. Asking CSS for
 * that means blurring every pixel of the window, and the page waits for the
 * compositor to do it each time the track changes — a tenth of a second and
 * more without a strong GPU. Out of focus is out of focus at any size, though:
 * this blurs a thumbnail, once, and lets the browser stretch it.
 */
import { calm, paletteOf } from '../utils/palette'
import type { ArtPalette } from '../utils/palette'


/** Enough pixels for a palette, and small enough that reading them is nothing. */
const SAMPLE_SIZE = 32

/** Stretched over a window this shows no edges, given {@link BLUR_PX}. */
const BACKDROP_SIZE = 96

/** About what 84px is to a window, as a share of the picture. */
const BLUR_PX = 6

/** Drawn past every edge, or the blur would pull transparency in from outside. */
const OVERSCAN = BLUR_PX * 3

/** Averaging a whole sleeve greys it; this puts some of the colour back. */
const SATURATION = 1.1

export interface CoverScene {
  readonly palette: ArtPalette | null

  /** A `blob:` URL; whoever asked for it lets go of it. */
  readonly backdrop: string
}

function draw (image: ImageBitmap, size: number, overscan = 0, filter = 'none'): OffscreenCanvas {
  const canvas  = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context)
    throw new Error('no canvas to draw a cover on')

  context.filter = filter
  context.drawImage(image, -overscan, -overscan, size + overscan * 2, size + overscan * 2)
  return canvas
}

function sample (canvas: OffscreenCanvas): Uint8ClampedArray | undefined {
  return canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
}

function calmed (canvas: OffscreenCanvas): OffscreenCanvas {
  const context = canvas.getContext('2d')
  const picture = context?.getImageData(0, 0, canvas.width, canvas.height)
  if (picture) {
    calm(picture.data)
    context?.putImageData(picture, 0, 0)
  }
  return canvas
}

/** Decoded and scaled down off the page's thread; what is left here is tiny. */
export async function readCover (url: string): Promise<CoverScene> {
  const file  = await (await fetch(url)).blob()
  const image = await createImageBitmap(file, { resizeWidth: BACKDROP_SIZE, resizeHeight: BACKDROP_SIZE, resizeQuality: 'medium' })

  try {
    const pixels   = sample(draw(image, SAMPLE_SIZE))
    const backdrop = calmed(draw(image, BACKDROP_SIZE, OVERSCAN, `blur(${BLUR_PX}px) saturate(${SATURATION})`))

    return {
      palette:  pixels ? paletteOf(pixels) : null,
      backdrop: URL.createObjectURL(await backdrop.convertToBlob({ type: 'image/webp', quality: 0.9 })),
    }
  }
  finally {
    image.close()
  }
}
