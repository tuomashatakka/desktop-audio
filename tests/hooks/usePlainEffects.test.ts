import { act } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { usePlainEffects } from '../../src/app/hooks/usePlainEffects'
import { fakeHost } from '../helpers/fakeData'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const effectsWith = async (hasGpu?: () => Promise<boolean>) => {
  renderHookWithProviders(usePlainEffects, { host: fakeHost(hasGpu && { hasGpu }) })
  await act(async () => {})
  return document.documentElement.getAttribute('data-effects')
}

afterEach(() => {
  document.documentElement.removeAttribute('data-effects')
})

describe('usePlainEffects', () => {
  it('does without the costly ones only where there is no graphics card', async () => {
    expect(await effectsWith(async () =>
      true)).toBeNull()
    expect(await effectsWith(async () =>
      false)).toBe('plain')
  })

  it('leaves everything as it is where nobody can tell', async () => {
    expect(await effectsWith()).toBeNull()
    expect(await effectsWith(async () =>
      await Promise.reject(new Error('no such thing')))).toBeNull()
  })
})
