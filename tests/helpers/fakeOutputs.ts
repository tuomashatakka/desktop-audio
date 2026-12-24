/** The system's sound devices, to be plugged in and out by a test. */
import { onTestFinished } from 'vitest'


class FakeMediaDevices extends EventTarget {
  names: readonly string[]

  constructor (names: readonly string[]) {
    super()
    this.names = names
  }

  async enumerateDevices () {
    return [ 'default', ...this.names ].map(name =>
      ({ kind: 'audiooutput', deviceId: name === 'default' ? name : `id of ${name}`, label: name }))
  }

  /** From now on these are there, and the page is told so. */
  have (...names: readonly string[]): void {
    this.names = names
    this.dispatchEvent(new Event('devicechange'))
  }
}

export function fakeOutputs (...names: readonly string[]): FakeMediaDevices {
  const devices = new FakeMediaDevices(names)
  // Not something jsdom has: it is there for one test, and gone again.
  Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true })
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
  })
  return devices
}
