/**
 * What jsdom leaves out, filled in once for every test.
 *
 * Only absences belong here. Anything a single suite wants to *control* —
 * playback, the library — comes from `tests/helpers` instead.
 */
import { cleanup } from '@testing-library/react'
import * as domMatchers from '@testing-library/jest-dom/matchers'
import { afterEach, expect, vi } from 'vitest'
import { flushStorage } from '../src/app/utils/storage'
import { FakeAudio, FakeAudioContext, resetFakeAudio } from './helpers/fakeAudio'


const stored    = new Map<string, string>()
const animation = { cancel: () => {} } as Animation

expect.extend(domMatchers)

// Node has a `localStorage` of its own now, and it is not the page's.
vi.stubGlobal('localStorage', {
  getItem: (key: string) =>
    stored.get(key) ?? null,
  setItem: (key: string, value: string) =>
    stored.set(key, value),
  removeItem: (key: string) =>
    stored.delete(key),
  clear: () =>
    stored.clear(),
})

vi.stubGlobal('Audio', FakeAudio)
vi.stubGlobal('AudioContext', FakeAudioContext)
vi.stubGlobal('ResizeObserver', class {
  observe () { /* nothing is ever laid out here */ }
  unobserve () { /* as above */ }
  disconnect () { /* as above */ }
})
vi.stubGlobal('Worker', class extends EventTarget {
  postMessage () { /* answers nothing: no test decodes audio through the page */ }
  terminate () { /* as above */ }
})
Element.prototype.scrollIntoView = () => {}
Element.prototype.scrollTo       = () => {}
Element.prototype.scroll         = () => {}
Element.prototype.animate        = () =>
  animation

// Drawing is skipped without a context, and jsdom complains about being asked.
HTMLCanvasElement.prototype.getContext = () =>
  null

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}

// jsdom has neither the popover methods nor the `:popover-open` state.
const openPopovers   = new WeakSet<Element>()
const nativeMatches  = Element.prototype.matches
const setPopoverOpen = (element: HTMLElement, open: boolean) => {
  if (openPopovers.has(element) === open)
    return

  if (open)
    openPopovers.add(element)
  else
    openPopovers.delete(element)
  element.dispatchEvent(Object.assign(new Event('toggle'), { newState: open ? 'open' : 'closed' }))
}

HTMLElement.prototype.matches = function (this: HTMLElement, selector: string) {
  return selector === ':popover-open' ? openPopovers.has(this) : nativeMatches.call(this, selector)
} as typeof nativeMatches
HTMLElement.prototype.showPopover = function (this: HTMLElement) {
  setPopoverOpen(this, true)
}
HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
  setPopoverOpen(this, false)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  // Writes are lazy, so one could otherwise land in the middle of the next test.
  flushStorage()
  stored.clear()
  resetFakeAudio()
})
