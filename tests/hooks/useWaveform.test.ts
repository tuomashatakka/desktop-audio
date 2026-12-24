import { waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { StoredWaveform } from '../../src/app/data/DataSource'
import { useWaveform } from '../../src/app/hooks/useWaveform'
import { fakeData } from '../helpers/fakeData'
import { makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const measured = vi.hoisted(() =>
  vi.fn())

const ONE = makeTrack({ id: 'one' })
const TWO = makeTrack({ id: 'two' })

vi.mock('../../src/app/workers/task', () =>
  ({ createTaskClient: () =>
    measured }))

async function look (stored: Readonly<Record<string, StoredWaveform>>) {
  const data       = fakeData({ readWaveform: vi.fn(async (id: string) =>
    stored[id] ?? null) })
  const onMeasured = vi.fn()
  const { result } = renderHookWithProviders(() =>
    useWaveform(ONE, TWO, onMeasured), { data })
  await waitFor(() =>
    expect(onMeasured).toHaveBeenCalledTimes(2))
  return { data, onMeasured, bars: result.current }
}

describe('useWaveform', () => {
  it('uses what is stored, and measures the track that is up next ahead of time', async () => {
    const bars  = Float32Array.of(1)
    const fresh = { bars: Float32Array.of(2), gain: -2 }
    measured.mockReset().mockResolvedValue(fresh)

    const seen = await look({ one: { bars, gain: -1 }})
    expect(seen.bars).toBe(bars)
    expect(seen.onMeasured.mock.calls).toEqual([[ 'one', -1 ], [ 'two', -2 ]])
    expect(seen.data.saveWaveform).toHaveBeenCalledExactlyOnceWith('two', fresh)
  })

  it('measures again what was measured before there were gains', async () => {
    const fresh = { bars: Float32Array.of(2), gain: -2 }
    measured.mockReset().mockResolvedValue(fresh)

    const seen = await look({ one: { bars: Float32Array.of(1), gain: null }, two: { bars: Float32Array.of(3), gain: 0 }})
    expect(measured).toHaveBeenCalledOnce()
    expect(seen.bars).toBe(fresh.bars)
    expect(seen.onMeasured.mock.calls).toEqual([[ 'one', -2 ], [ 'two', 0 ]])
  })
})
