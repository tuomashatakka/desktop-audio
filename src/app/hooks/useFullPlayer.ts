import { useUI } from '../contexts'
import { useHeightTier } from './useHeightTier'


/**
 * Whether the full player is showing. In a window that is all but a strip there is no room for
 * it, and none is needed: there the small one is all there is. It comes back with the room.
 */
export function useFullPlayer (): boolean {
  const { overlay } = useUI()
  const tier        = useHeightTier()
  return overlay === 'player' && (tier === 'normal' || tier === 'snug')
}
