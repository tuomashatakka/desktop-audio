import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MenuList } from '../../../src/app/components/composite/ContextMenu'
import type { MenuEntry } from '../../../src/app/components/composite/ContextMenu'


function renderMenu () {
  const calls: string[] = []
  const act             = (name: string) =>
    () => {
      calls.push(name)
    }

  const items: readonly MenuEntry[] = [
    { label: 'Play', icon: 'play', onSelect: act('play') },
    { label: 'Add to', items: [{ label: 'Mix', onSelect: act('mix') }, { label: 'New', onSelect: act('new') }]},
    null,
    { label: 'Unavailable', disabled: true },
    { label: 'Remove', icon: 'trash', danger: true, onSelect: act('remove') },
  ]
  render(
    <MenuList items={ items } onClose={ act('close') } />
  )
  return calls
}

const button = (name: string) =>
  screen.getByRole('button', { name })

describe('MenuList', () => {
  it('is plain buttons, closed before the chosen one acts', () => {
    const calls = renderMenu()
    fireEvent.click(button('Play'))

    // The other way round, a dialog the action opens would be behind the menu.
    expect(calls).toEqual([ 'close', 'play' ])
    expect(button('Unavailable')).toBeDisabled()
    expect(button('Remove')).toHaveAttribute('data-danger')
    expect(screen.getByRole('separator')).toBeInTheDocument()
  })

  it('drills into a nested list and back out again', () => {
    const calls = renderMenu()
    fireEvent.click(button('Add to'))
    expect(calls).toEqual([])
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()

    fireEvent.keyDown(button('Mix'), { key: 'ArrowLeft' })
    expect(button('Play')).toBeInTheDocument()

    fireEvent.click(button('Add to'))
    fireEvent.click(button('Mix'))
    expect(calls).toEqual([ 'close', 'mix' ])
  })

  it('moves with the arrow keys, round the ends and past what is disabled', () => {
    renderMenu()

    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key })
    button('Play').focus()

    press('ArrowDown')
    expect(button('Add to')).toHaveFocus()
    press('ArrowDown')
    expect(button('Remove')).toHaveFocus()
    press('ArrowDown')
    expect(button('Play')).toHaveFocus()
    press('ArrowUp')
    expect(button('Remove')).toHaveFocus()
  })
})
