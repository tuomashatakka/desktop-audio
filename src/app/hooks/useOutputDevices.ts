import { useEffect, useState } from 'react'
import { isSameOutputs, listOutputs, onOutputsChange } from '../services/playback/outputs'
import type { OutputDevice } from '../services/playback/outputs'
import { noop } from '../utils/noop'


/**
 * What sound can come out of right now, `null` until that is known.
 *
 * @param active Asking has the system look: `false` where nobody needs the answer.
 */
export function useOutputDevices (active = true): readonly OutputDevice[] | null {
  const [ devices, setDevices ] = useState<readonly OutputDevice[] | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to the system's devices, which come and go on their own.
  useEffect(() => {
    if (!active)
      return

    let live   = true
    const look = () =>
      void listOutputs()
        .then(found =>
          live && setDevices(current =>
            isSameOutputs(current, found) ? current : found))
        .catch(noop)
    const changes = onOutputsChange(look)
    look()
    return () => {
      live = false
      changes.dispose()
      // What there was is no answer to what there is by the next time it is asked.
      setDevices(null)
    }
  }, [ active ])

  return devices
}
