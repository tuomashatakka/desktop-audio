/** The things sound can come out of. */
import { disposable, listen } from '../../utils/events'
import type { Subscription } from '../../utils/events'


/** What the browser lists beside the real ones, for whichever the system has picked. */
const ALIASES: ReadonlySet<string> = new Set([ '', 'default', 'communications' ])

export interface OutputDevice {
  readonly id:   string
  readonly name: string
}

const mediaDevices = (): MediaDevices | undefined =>
  'setSinkId' in AudioContext.prototype ? navigator.mediaDevices : undefined

/** Those that can be chosen: none, where the browser will not say what they are called. */
export async function listOutputs (): Promise<readonly OutputDevice[]> {
  const devices = await mediaDevices()?.enumerateDevices() ?? []

  return devices
    .filter(({ kind, deviceId, label }) =>
      kind === 'audiooutput' && label !== '' && !ALIASES.has(deviceId))
    .map(({ deviceId, label }) =>
      ({ id: deviceId, name: label }))
}

/** Told when one is plugged in, or out. */
export function onOutputsChange (listener: () => void): Subscription {
  const devices = mediaDevices()
  return devices ? listen(devices, 'devicechange', listener) : disposable(() => {})
}
