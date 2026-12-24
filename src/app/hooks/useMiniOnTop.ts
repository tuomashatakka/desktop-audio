/** Keeps the window above all others for as long as it is a small one, if that is wanted. */
import { useEffect } from 'react'
import { useSettings } from '../contexts'
import { useHost } from '../data'
import { useHeightTier } from './useHeightTier'


export function useMiniOnTop (): void {
  const host          = useHost()
  const { miniOnTop } = useSettings()
  const isSmall       = useHeightTier() !== 'normal'

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Tells the system's window manager, which nothing here renders.
  useEffect(() =>
    host.setOnTop?.(miniOnTop && isSmall), [ host, miniOnTop, isSmall ])
}
