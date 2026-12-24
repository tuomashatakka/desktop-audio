import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AppLayout } from '../../src/app/layout/AppLayout'
import { UIProvider } from '../../src/app/contexts'


describe('AppLayout', () => {
  it('renders semantic titlebar, sidebar, main, and player slots', () => {
    render(
      <UIProvider value={{ sidebarOpen: true }}>
        <AppLayout
          titlebar={ <div data-testid='titlebar'>Titlebar</div> }
          sidebar={ <div data-testid='sidebar'>Sidebar</div> }
          main={ <div data-testid='main'>Main Content</div> }
          player={ <div data-testid='player'>Player</div> } />
      </UIProvider>
    )

    expect(screen.getByTestId('titlebar').closest('header')).toHaveClass('titlebar')
    expect(screen.getByTestId('sidebar').closest('aside')).toHaveClass('app-sidebar')
    expect(screen.getByTestId('main').closest('main')).toHaveClass('app-main', 'view-content')
    expect(screen.getByTestId('player').closest('footer')).toHaveClass('app-player')
  })

  it('renders without optional slots', () => {
    render(
      <UIProvider>
        <AppLayout main={ <div data-testid='main'>Main Only</div> } />
      </UIProvider>
    )

    expect(screen.getByTestId('main')).toBeInTheDocument()
    expect(document.querySelector('.app-player')).not.toBeInTheDocument()
  })

  it('keeps a closed sidebar mounted and removes it from interaction', () => {
    render(
      <UIProvider value={{ sidebarOpen: false }}>
        <AppLayout
          sidebar={ <div data-testid='sidebar'>Sidebar</div> }
          main={ <div>Main</div> } />
      </UIProvider>
    )

    const sidebar = screen.getByTestId('sidebar').closest('aside')
    expect(sidebar).toHaveAttribute('aria-hidden', 'true')
    expect(sidebar).toHaveAttribute('inert')
  })

  it('renders the overlays slot outside the workspace', () => {
    const { container } = render(
      <UIProvider>
        <AppLayout main={ <div>Content</div> } overlays={ <div data-testid='overlays' /> } />
      </UIProvider>
    )

    expect(container.firstChild).toHaveClass('app-shell')
    expect(screen.getByTestId('overlays').closest('.app-workspace')).toBeNull()
  })

  it('exposes the persisted sidebar width as a shell custom property', () => {
    const { container } = render(
      <UIProvider value={{ sidebarWidth: 264 }}>
        <AppLayout main={ <div>Content</div> } />
      </UIProvider>
    )

    expect(container.firstChild).toHaveStyle('--sidebar-w: 264px')
  })

  it('renders main content in app-main', () => {
    render(
      <UIProvider>
        <AppLayout main={ <span data-testid='content'>Hello</span> } />
      </UIProvider>
    )

    expect(screen.getByTestId('content').closest('.app-main')).toBeInTheDocument()
  })

  it('exposes the window height tier on the shell', () => {
    Object.defineProperty(window, 'innerHeight', { value: 240, configurable: true, writable: true })

    render(
      <UIProvider>
        <AppLayout main={ <span data-testid='content'>Hello</span> } />
      </UIProvider>
    )

    const shell = screen.getByTestId('content').closest('.app-shell')
    expect(shell).toHaveAttribute('data-height-tier', 'compact')
  })
})
