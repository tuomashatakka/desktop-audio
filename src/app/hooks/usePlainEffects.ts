/**
 * Does without the effects only a graphics card can draw in time.
 *
 * What is blended or blurred over the whole window is next to nothing for one. Where there is
 * none, as in a virtual machine or over a remote desktop, it is most of what a frame costs,
 * and the more so the bigger the window. What `plain` leaves out is said in tokens.css.
 */
import { useEffect } from 'react'
import { useHost } from '../data'


export function usePlainEffects (): void {
  const host = useHost()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Asks the system once, and writes the answer on the root element for the stylesheet.
  useEffect(() => {
    host.hasGpu?.().then(hasGpu => {
      if (!hasGpu)
        document.documentElement.setAttribute('data-effects', 'plain')
    }, () => {
      // Then it stays as it is.
    })
  }, [ host ])
}
