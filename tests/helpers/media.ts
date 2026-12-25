import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'


/** Has every media query say `matches`, until told otherwise with what this returns. */
export function answerMedia (matches: boolean): (matches: boolean) => void {
  const media = Object.assign(new EventTarget(), { matches })
  vi.stubGlobal('matchMedia', () =>
    media)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })

  return changed =>
    act(() => {
      media.matches = changed
      media.dispatchEvent(new Event('change'))
    })
}
