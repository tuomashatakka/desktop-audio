import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { isSameOutputs, listOutputs, LOOK_EVERY_MS, needsLooking, onOutputsChange } from '../services/playback/outputs'
import type { OutputDevice } from '../services/playback/outputs'
import { noop } from '../utils/noop'


interface OutputDevicesOptions {

  /** Asking has the system look: `false` where nobody needs the answer. */
  readonly active?: boolean

  /**
   * Whether one that goes has to be noticed at once. On Linux that is done by looking
   * every so often, which keeps a part of the browser running that otherwise is not.
   */
  readonly watching?: boolean
}

type Found = readonly OutputDevice[] | null

/** Leaves things as they are where nothing has changed, or where nobody is waiting any more. */
function look (setDevices: Dispatch<SetStateAction<Found>>, signal: AbortSignal): void {
  listOutputs()
    .then(found =>
      signal.aborted || setDevices(current =>
        isSameOutputs(current, found) ? current : found))
    .catch(noop)
}

/** What sound can come out of right now, `null` until that is known. */
export function useOutputDevices ({ active = true, watching = true }: OutputDevicesOptions = {}): Found {
  const [ devices, setDevices ] = useState<Found>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to the system's devices, which come and go on their own.
  useEffect(() => {
    if (!active)
      return

    const controller = new AbortController()
    const changes    = onOutputsChange(() =>
      look(setDevices, controller.signal))
    look(setDevices, controller.signal)
    return () => {
      controller.abort()
      changes.dispose()
      // What there was is no answer to what there is by the next time it is asked.
      setDevices(null)
    }
  }, [ active ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- The same by the clock, where nobody says.
  useEffect(() => {
    if (!active || !watching || !needsLooking())
      return

    const controller = new AbortController()
    const clock      = setInterval(() =>
      look(setDevices, controller.signal), LOOK_EVERY_MS)
    look(setDevices, controller.signal)
    return () => {
      controller.abort()
      clearInterval(clock)
    }
  }, [ active, watching ])

  return devices
}
