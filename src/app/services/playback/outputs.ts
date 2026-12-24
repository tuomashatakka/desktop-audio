/** The things sound can come out of. */
import { disposable, listen } from '../../utils/events'
import type { Subscription } from '../../utils/events'
import { noop } from '../../utils/noop'


/** What the browser lists beside the real ones, for whichever the system has picked. */
const ALIASES: ReadonlySet<string> = new Set([ '', 'default', 'communications' ])

/** How often to look, where the system does not say. */
export const LOOK_EVERY_MS = 2000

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
  return devices ? listen(devices, 'devicechange', listener) : disposable(noop)
}

/**
 * Whether that is not to be relied on. Chromium hears of hardware from udev on Linux, which
 * knows nothing of a headset that is connected by Bluetooth, or of anything else a sound
 * server comes up with.
 */
export const needsLooking = (): boolean =>
  navigator.userAgent.includes('Linux')

/** Whether two answers come to the same. */
export const isSameOutputs = (a: readonly OutputDevice[] | null, b: readonly OutputDevice[]): boolean =>
  a?.length === b.length && a.every(({ id }, i) =>
    id === b[i]?.id)
