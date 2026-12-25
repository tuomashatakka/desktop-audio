import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AppLayout } from '../../src/app/layout/AppLayout'
import { UIProvider, useUI } from '../../src/app/contexts'
import { flushStorage } from '../../src/app/utils/storage'
import { answerMedia } from '../helpers/media'


function Toggle () {
  const { toggleSidebar, sidebarOpen } = useUI()
  return <button className='menu-toggle' type='button' onClick={ toggleSidebar }>
    {sidebarOpen ? 'Collapse' : 'Expand'}
  </button>
}

function Places () {
  const { selectFolder, openOverlay } = useUI()
  return <>
    <button
      type='button' onClick={ () =>
        selectFolder('/music') }>Music
    </button>

    <button
      type='button' onClick={ () =>
        openOverlay('settings') }>Settings
    </button>

    <h2>Folders</h2>
  </>
}

const renderShell = () =>
  render(
    <UIProvider>
      <AppLayout titlebar={ <Toggle /> } sidebar={ <Places /> } main={ <p>Songs</p> } />
    </UIProvider>
  )

const isOpen = () =>
  document.querySelector('.app-shell')?.hasAttribute('data-sidebar-open')

const click = (text: string) => {
  const target = screen.getByText(text)
  target.focus()
  fireEvent.click(target)
}

describe('the sidebar of a narrow window', () => {
  it.each([ 'Music', 'Settings', 'Songs' ])('goes once "%s" was clicked, and gives the focus back', name => {
    answerMedia(true)
    renderShell()
    click('Expand')
    expect(isOpen()).toBe(true)

    click(name)
    expect(isOpen()).toBe(false)
    if (name !== 'Songs')
      expect(screen.getByText('Expand')).toHaveFocus()
  })

  it('goes for Escape, and not for a click on what is no place to go', () => {
    answerMedia(true)
    renderShell()
    click('Expand')
    click('Folders')
    expect(isOpen()).toBe(true)

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(isOpen()).toBe(false)
  })

  it('leaves the one of a wide window as it was', () => {
    const isNarrow = answerMedia(false)
    const shell    = renderShell()
    click('Expand')
    click('Songs')
    click('Music')
    expect(isOpen()).toBe(true)

    isNarrow(true)
    expect(isOpen()).toBe(false)
    click('Expand')

    isNarrow(false)
    expect(isOpen()).toBe(true)
    isNarrow(true)
    expect(isOpen()).toBe(false)

    shell.unmount()
    flushStorage()
    isNarrow(false)
    renderShell()
    expect(isOpen()).toBe(true)
  })
})
