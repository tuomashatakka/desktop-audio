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
import { useEffect } from 'react'
import { useNowPlaying } from '../contexts'
import type { ArtPalette } from '../utils/palette'
import type { Scene } from './useCoverScene'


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

function writeScene (target: HTMLElement, { palette, backdrop }: Scene): void {
  if (!palette) {
    for (const name of [ ...Object.values(ROLE_VARS), LUM_VAR, IMAGE_VAR ])
      target.style.removeProperty(name)
    target.removeAttribute(TICK_ATTR)
    return
  }

  for (const [ role, name ] of Object.entries(ROLE_VARS))
    target.style.setProperty(name, palette[role as keyof typeof ROLE_VARS])
  target.style.setProperty(LUM_VAR, palette.lum.toFixed(3))

  if (!backdrop) {
    target.style.removeProperty(IMAGE_VAR)
    target.removeAttribute(TICK_ATTR)
    return
  }

  // A custom property change alone won't restart an animation; a changed
  // `animation-name` will, and that's all the two ticks select between.
  target.style.setProperty(IMAGE_VAR, `url("${backdrop}")`)
  target.setAttribute(TICK_ATTR, target.getAttribute(TICK_ATTR) === 'a' ? 'b' : 'a')
}

/**
 * Writes the current scene onto `body`, and returns the palette so a single
 * caller can hand it to `useAppearance`.
 *
 * Returning rather than writing `--accent` here is deliberate: two hooks
 * writing the same custom property on the same element is a race whose winner
 * depends on effect ordering. `useAppearance` is the only writer of `--accent`.
 */
export function useAmbientPalette (): ArtPalette | null {
  const { scene } = useNowPlaying()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Writes `--art-*` onto `body`.
  useEffect(() =>
    writeScene(document.body, scene), [ scene ])

  return scene.palette
}
