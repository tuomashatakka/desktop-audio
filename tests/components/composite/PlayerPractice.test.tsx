import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlayerPractice } from '../../../src/app/components/composite/PlayerPractice'
import { useAudio } from '../../../src/app/contexts'
import { makeTrack } from '../../helpers/fixtures'
import { renderWithProviders } from '../../helpers/renderWithProviders'


let audio: ReturnType<typeof useAudio>

function Probe () {
  audio = useAudio()
  return null
}

async function renderPlaying () {
  renderWithProviders(
    <>
      <Probe />
      <PlayerPractice />
    </>
  )
  await act(async () =>
    audio.play(makeTrack({ duration: 200 })))
}

describe('PlayerPractice', () => {
  it('has nothing to offer in silence', () => {
    renderWithProviders(
      <PlayerPractice />
    )
    expect(screen.getByRole('group', { name: 'Practice' })).toBeDisabled()
  })

  it('sets the speed, and puts it back', async () => {
    await renderPlaying()
    fireEvent.change(screen.getByRole('slider', { name: 'Speed' }), { target: { value: '0.75' }})
    expect(audio.rate).toBe(0.75)

    fireEvent.click(screen.getByRole('button', { name: /^Speed 75%/ }))
    expect(audio.rate).toBe(1)
  })

  it('is one button for a whole loop, and says what it does next', async () => {
    await renderPlaying()

    const press = (name: string) =>
      fireEvent.click(screen.getByRole('button', { name }))
    act(() =>
      audio.seek(65))
    press('A–B: Start a loop here')
    act(() =>
      audio.seek(80))
    press('1:05 –: End the loop here')
    press('1:05 – 1:20: Stop looping')
    expect(audio.loop).toBeNull()
  })
})
