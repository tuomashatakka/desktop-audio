import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Overlay, PromptDialog } from '../../../src/app/components/atomic'


const prompt = (open: boolean, onConfirm = vi.fn()) =>
  <PromptDialog open={ open } title='New playlist' placeholder='Name' onConfirm={ onConfirm } onClose={ vi.fn() } />

const field = () =>
  screen.getByPlaceholderText('Name')

describe('PromptDialog', () => {
  it('is ready to be typed in as soon as it opens, and keeps out of the way until then', () => {
    const { rerender } = render(prompt(false))
    expect(field()).not.toHaveFocus()

    rerender(prompt(true))
    expect(field()).toHaveFocus()
  })

  it('takes a name, but not an empty one', () => {
    const onConfirm = vi.fn()
    render(prompt(true, onConfirm))

    fireEvent.change(field(), { target: { value: '  ' }})
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled()

    fireEvent.change(field(), { target: { value: ' Mix ' }})
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('Mix')
  })

  it('begins with what there is to be changed, whichever that is this time', () => {
    const onConfirm = vi.fn()
    const rename    = (initial: string) =>
      <PromptDialog open title='Rename' placeholder='Name' initial={ initial } onConfirm={ onConfirm } onClose={ vi.fn() } />

    const { rerender } = render(rename('Mix'))
    expect(field()).toHaveValue('Mix')
    fireEvent.change(field(), { target: { value: 'Mix 2' }})
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('Mix 2')

    rerender(rename('Other'))
    expect(field()).toHaveValue('Other')
  })

  it('closes without taking the overlay it was opened from along', () => {
    const onClose = vi.fn()
    const onOuter = vi.fn()
    render(
      <Overlay open label='Outer' onClose={ onOuter }>
        <PromptDialog open title='Inner' placeholder='Name' onConfirm={ vi.fn() } onClose={ onClose } />
      </Overlay>
    )

    act(() =>
      (screen.getByRole('dialog', { name: 'Inner' }) as HTMLDialogElement).close())
    expect(onClose).toHaveBeenCalledOnce()
    expect(onOuter).not.toHaveBeenCalled()
  })
})
