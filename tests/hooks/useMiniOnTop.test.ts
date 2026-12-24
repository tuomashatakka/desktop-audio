import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSettings } from '../../src/app/contexts'
import { useMiniOnTop } from '../../src/app/hooks/useMiniOnTop'
import { fakeHost } from '../helpers/fakeData'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


function resizeTo (height: number): void {
  act(() => {
    window.innerHeight = height
    window.dispatchEvent(new Event('resize'))
  })
}

describe('useMiniOnTop', () => {
  it('keeps the window on top while it is small, and only if asked to', () => {
    const setOnTop   = vi.fn()
    const { result } = renderHookWithProviders(() => {
      useMiniOnTop()
      return useSettings()
    }, { host: fakeHost({ setOnTop }) })

    resizeTo(200)
    expect(setOnTop).toHaveBeenLastCalledWith(false)
    act(() =>
      result.current.setMiniOnTop(true))
    expect(setOnTop).toHaveBeenLastCalledWith(true)
    resizeTo(900)
    expect(setOnTop).toHaveBeenLastCalledWith(false)
  })
})
