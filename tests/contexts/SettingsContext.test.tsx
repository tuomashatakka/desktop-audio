import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSettings } from '../../src/app/contexts'
import { withEqGain } from '../../src/app/services/dspChain'
import { EQ_BANDS } from '../../src/app/services/eqBands'
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/app/services/settings'
import { flushStorage, readStoredJson } from '../../src/app/utils/storage'
import { fakeHost } from '../helpers/fakeData'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const KEY = 'desktop-audio-settings'

async function renderSettings (musicDir: string | null = null) {
  const host = fakeHost({ getMusicDir: vi.fn(async () =>
    musicDir) })
  const hook = renderHookWithProviders(useSettings, { host, firstRun: true })
  // The first run asks the host where music lives.
  await act(async () => {})
  return { host, ...hook }
}

describe('SettingsContext', () => {
  it('starts from the defaults, in the system\'s music folder', async () => {
    const { result } = await renderSettings('/home/me/Music')

    expect(result.current).toMatchObject({ ...DEFAULT_SETTINGS, libraryPaths: [ '/home/me/Music' ], ready: true })
  })

  it('starts empty when there is no such folder', async () => {
    const { result } = await renderSettings()
    expect(result.current).toMatchObject({ libraryPaths: [], ready: true })
  })

  it('does not ask again once there are settings, even with no folders in them', async () => {
    localStorage.setItem(KEY, JSON.stringify({ libraryPaths: []}))

    const { host, result } = await renderSettings('/home/me/Music')

    expect(host.getMusicDir).not.toHaveBeenCalled()
    expect(result.current.libraryPaths).toEqual([])
  })

  it('adds each folder once, and removes it', async () => {
    const { result } = await renderSettings()
    act(() => {
      result.current.addLibraryPath('/a')
      result.current.addLibraryPath('/a')
      result.current.addLibraryPath('/b')
      result.current.removeLibraryPath('/a')
    })
    expect(result.current.libraryPaths).toEqual([ '/b' ])
  })

  it('keeps numbers within their bounds', async () => {
    const { result } = await renderSettings()
    act(() => {
      result.current.setVolume(7)
      result.current.setFontScale(0.1)
      result.current.setCrossfade(-3)
    })
    expect(result.current).toMatchObject({ volume: 1, fontScale: 0.8, crossfade: 0 })
  })

  it('unmutes when the volume is moved', async () => {
    const { result } = await renderSettings()
    act(() =>
      result.current.setMuted(true))
    act(() =>
      result.current.setVolume(0.4))
    expect(result.current).toMatchObject({ volume: 0.4, muted: false })
  })

  it('lets two DSP writes in one tick build on each other, within range', async () => {
    const { result } = await renderSettings()
    act(() => {
      result.current.updateDsp(dsp =>
        withEqGain(dsp, 0, 99))
      result.current.updateDsp(dsp =>
        withEqGain(dsp, 1, -2))
    })
    expect(result.current.dsp.eq.gains.slice(0, 3)).toEqual([ 12, -2, 0 ])
  })

  it('writes one snapshot for a whole burst of changes', async () => {
    const { result } = await renderSettings()
    const write      = vi.spyOn(localStorage, 'setItem')
    act(() => {
      for (let i = 0; i < 100; i++)
        result.current.setVolume(i / 100)
    })
    flushStorage()

    expect(write.mock.calls.filter(([ key ]) =>
      key === KEY)).toHaveLength(1)
    expect(readStoredJson(KEY)).toMatchObject({ volume: 0.99 })
  })

  it('has to be used inside its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      renderHook(useSettings)).toThrow('useSettings must be used within SettingsProvider')
  })
})

describe('normalizeSettings', () => {
  it.each([ null, 'nonsense', 42, []])('makes the defaults out of %j', stored => {
    expect(normalizeSettings(stored)).toEqual(DEFAULT_SETTINGS)
  })

  it('falls back for junk and clamps what is out of range', () => {
    expect(normalizeSettings({
      theme:           'neon',
      uiFont:          'comic',
      monoFont:        42,
      accentSource:    null,
      uiDensity:       'huge',
      fontScale:       99,
      ambientStrength: -5,
      libraryPaths:    [ '/a', 7 ],
      compactSize:     { width: 'wide' },
      muted:           'yes',
    })).toEqual({ ...DEFAULT_SETTINGS, fontScale: 1.4, ambientStrength: 0, libraryPaths: [ '/a' ]})
  })

  /* A short `gains` array would silently leave the trailing bands unwritten. */
  it('repairs a stored DSP slice rather than trusting it', () => {
    const { dsp } = normalizeSettings({ dsp: { eq: { on: true, gains: [ 3, 4 ]}, compressor: { threshold: -900 }}})

    expect(dsp.eq.gains).toHaveLength(EQ_BANDS.length)
    expect(dsp.compressor.threshold).toBe(-60)
  })

  it('keeps the curves that can still be made sense of', () => {
    const { eqPresets } = normalizeSettings({ eqPresets: [{ name: 'Mine', gains: [ 3, 900 ]}, { name: '' }, 'junk', null, { gains: []}]})
    expect(eqPresets).toHaveLength(1)
    expect(eqPresets[0]?.gains.slice(0, 3)).toEqual([ 3, 12, 0 ])
  })

  it('drops what this build does not know', () => {
    expect(normalizeSettings({ defaultDensity: 'compact' })).not.toHaveProperty('defaultDensity')
  })
})
