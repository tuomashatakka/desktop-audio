import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrequencyMatrix } from '../../../src/app/components/composite/FrequencyMatrix'


/** An analyser stuck on one loud A4, until it is told to go quiet. */
function fakeAnalyzer () {
  let level = 255

  const analyzer = {
    fftSize:              4096,
    frequencyBinCount:    2048,
    context:              { sampleRate: 44_100 },
    getByteFrequencyData: vi.fn((bins: Uint8Array) => {
      bins.fill(0)
      bins[41] = level
    }),
  }

  return {
    analyzer: analyzer as typeof analyzer & AnalyserNode,
    hush:     () => {
      level = 0
    },
  }
}

const reads = (analyzer: AnalyserNode) =>
  vi.mocked(analyzer.getByteFrequencyData).mock.calls.length

const frames = async (count: number) =>
  await act(async () =>
    await vi.advanceTimersByTimeAsync(count * 16))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('FrequencyMatrix', () => {
  it('names nothing unless the notes are switched on', async () => {
    const { analyzer }            = fakeAnalyzer()
    const { container, rerender } = render(
      <FrequencyMatrix open isPlaying analyzer={ analyzer } />
    )
    await frames(20)
    expect(container.querySelectorAll('.matrix-peak')).toHaveLength(0)

    rerender(
      <FrequencyMatrix open isPlaying showNotes analyzer={ analyzer } />
    )
    await frames(20)

    const readout = screen.getByRole('region', { name: 'Frequency spectrum' })
    expect(readout.querySelector('dt')).toHaveTextContent('A4')
    expect(readout.querySelector('dd')).toHaveTextContent(/4[34]\d Hz/)
  })

  /* It stays mounted in both players, and closed ones must cost nothing. */
  it('reads nothing while it is closed or off screen', async () => {
    const { analyzer } = fakeAnalyzer()
    const { rerender } = render(
      <FrequencyMatrix isPlaying open={ false } analyzer={ analyzer } />
    )
    await frames(20)
    rerender(
      <FrequencyMatrix isPlaying open live={ false } analyzer={ analyzer } />
    )
    await frames(20)

    expect(reads(analyzer)).toBe(0)
  })

  it('settles after a pause, rests, and wakes up again', async () => {
    const { analyzer, hush } = fakeAnalyzer()
    const { rerender }       = render(
      <FrequencyMatrix open isPlaying analyzer={ analyzer } />
    )
    await frames(20)
    hush()
    rerender(
      <FrequencyMatrix open isPlaying={ false } analyzer={ analyzer } />
    )
    await frames(200)

    const settled = reads(analyzer)
    await frames(200)
    expect(reads(analyzer)).toBe(settled)

    rerender(
      <FrequencyMatrix open isPlaying analyzer={ analyzer } />
    )
    await frames(20)
    expect(reads(analyzer)).toBeGreaterThan(settled)
  })

  it('has nothing to draw without an analyser', async () => {
    render(
      <FrequencyMatrix open isPlaying showNotes analyzer={ null } />
    )
    await frames(20)
    expect(screen.queryByText(/Hz$/)).toBeNull()
  })
})
