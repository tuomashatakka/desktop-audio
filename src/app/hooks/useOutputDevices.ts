import { useEffect, useState } from 'react'
import { listOutputs, onOutputsChange } from '../services/playback/outputs'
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

    const look = () =>
      void listOutputs().then(setDevices)
        .catch(noop)
    const changes = onOutputsChange(look)
    look()
    return () =>
      changes.dispose()
  }, [ active ])

  return devices
}
