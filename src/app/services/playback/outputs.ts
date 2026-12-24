/** The things sound can come out of. */
import { disposable, listen } from '../../utils/events'
import type { Subscription } from '../../utils/events'
import { noop } from '../../utils/noop'


/** What the browser lists beside the real ones, for whichever the system has picked. */
const ALIASES: ReadonlySet<string> = new Set([ '', 'default', 'communications' ])

/** How often to look, where the system does not say. */
const LOOK_EVERY_MS = 2000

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

/**
 * Told when one is plugged in, or out — and on Linux every so often whether or not, as
 * Chromium hears of hardware from udev there, which knows nothing of a headset that is
 * connected by Bluetooth or of anything else a sound server comes up with.
 */
export function onOutputsChange (listener: () => void): Subscription {
  const devices = mediaDevices()
  if (!devices)
    return disposable(noop)

  const changes = listen(devices, 'devicechange', listener)
  const clock   = navigator.userAgent.includes('Linux') ? setInterval(listener, LOOK_EVERY_MS) : undefined

  return disposable(() => {
    changes.dispose()
    clearInterval(clock)
  })
}

/** Whether two answers come to the same. */
export const isSameOutputs = (a: readonly OutputDevice[] | null, b: readonly OutputDevice[]): boolean =>
  a?.length === b.length && a.every(({ id }, i) =>
    id === b[i]?.id)
