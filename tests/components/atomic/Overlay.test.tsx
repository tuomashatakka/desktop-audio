import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Overlay } from '../../../src/app/components/atomic/Overlay'


describe('Overlay', () => {
  it('keeps a native dialog mounted and controls its open state', () => {
    const onClose      = vi.fn()
    const { rerender } = render(
      <Overlay open={ false } title='Create playlist' onClose={ onClose }>
        <p>Dialog content</p>
      </Overlay>
    )

    const dialog = screen.getByText('Dialog content').closest('dialog')
    expect(dialog).not.toHaveAttribute('open')

    rerender(
      <Overlay open title='Create playlist' onClose={ onClose }>
        <p>Dialog content</p>
      </Overlay>
    )

    expect(dialog).toHaveAttribute('open')
    expect(screen.getByRole('dialog', { name: 'Create playlist' })).toBe(dialog)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('leaves it to whoever has it open whether Escape closes it, and hears of what closed anyway', () => {
    const onClose = vi.fn()
    render(
      <Overlay open label='A dialog' onClose={ onClose }>
        <input data-testid='file' type='file' />
      </Overlay>
    )

    const dialog = screen.getByRole('dialog', { name: 'A dialog' }) as HTMLDialogElement

    // Not taking a file after all is said in the same way, and bubbles.
    fireEvent(screen.getByTestId('file'), new Event('cancel', { bubbles: true }))
    expect(onClose).not.toHaveBeenCalled()

    const escape = new Event('cancel', { cancelable: true })
    fireEvent(dialog, escape)
    expect(escape.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()

    // Of a time before it was opened again.
    fireEvent(dialog, new Event('close'))
    expect(onClose).toHaveBeenCalledOnce()
    act(() =>
      dialog.close())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('gives separate dialogs unique accessible title relationships', () => {
    render(
      <>
        <Overlay open title='First dialog' onClose={ noop }>
          <p>First</p>
        </Overlay>

        <Overlay open title='Second dialog' onClose={ noop }>
          <p>Second</p>
        </Overlay>
      </>
    )

    const first  = screen.getByRole('dialog', { name: 'First dialog' })
    const second = screen.getByRole('dialog', { name: 'Second dialog' })
    expect(first.getAttribute('aria-labelledby')).not.toBe(second.getAttribute('aria-labelledby'))
  })
})

function noop () {}
