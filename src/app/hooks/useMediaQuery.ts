import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { listen } from '../utils/events'


/** Whether `query` is so, for as long as it is. Where there is nobody to ask, it is not. */
export function useMediaQuery (query: string): boolean {
  const media = useMemo(() =>
    typeof matchMedia === 'function' ? matchMedia(query) : null, [ query ])

  const subscribe = useCallback((onChange: () => void) => {
    const changes = media && listen(media, 'change', onChange)
    return () =>
      changes?.dispose()
  }, [ media ])

  return useSyncExternalStore(subscribe, () =>
    media?.matches ?? false)
}
