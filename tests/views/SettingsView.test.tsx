import { act, fireEvent, screen, within } from '@testing-library/react'
import { SettingsView } from '../../src/app/views/SettingsView'
import { describe, it, expect } from 'vitest'
import { fakeOutputs } from '../helpers/fakeOutputs'
import { chooseFiles, textFile } from '../helpers/fileDialog'
import { renderWithProviders } from '../helpers/renderWithProviders'
import { keybindingStore } from '../../src/app/services/keybindings'
import { noticeStore } from '../../src/app/services/notices'
import { flushStorage } from '../../src/app/utils/storage'


describe('SettingsView', () => {
  it('renders settings view', () => {
    renderWithProviders(
      <SettingsView />
    )

    expect(screen.getByRole('heading', { name: /library/i })).toBeInTheDocument()
  })

  it('keeps every settings section mounted behind native hash navigation', () => {
    renderWithProviders(
      <SettingsView />
    )

    const navigation = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(within(navigation).getByRole('link', { name: 'Library' })).toHaveAttribute('href', '#settings-library')
    expect(within(navigation).getByRole('link', { name: 'Appearance' })).toHaveAttribute('href', '#settings-appearance')
    expect(within(navigation).getByRole('link', { name: 'Hotkeys' })).toHaveAttribute('href', '#settings-hotkeys')
    expect(screen.getByRole('heading', { name: 'Playback' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'About' })).toBeInTheDocument()
  })

  it('customizes, validates, and resets persisted keyboard shortcuts', () => {
    keybindingStore.reset()
    renderWithProviders(
      <SettingsView />
    )

    const nextTrack = screen.getByRole('textbox', { name: 'Next track (letter)' })
    fireEvent.keyDown(nextTrack, { key: 'x' })
    expect(nextTrack).toHaveValue('X')

    fireEvent.keyDown(nextTrack, { key: 'p' })
    expect(nextTrack).toHaveValue('X')
    expect(screen.getByText('That shortcut is already assigned.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reset shortcuts' }))
    expect(nextTrack).toHaveValue('N')
  })

  it('offers what there is to play through, and keeps the choice when it is unplugged', async () => {
    const devices = fakeOutputs('Headphones')
    renderWithProviders(
      <SettingsView />
    )

    const field = await screen.findByRole('combobox', { name: 'Play through' })
    expect(within(field).getAllByRole('option')
      .map(({ textContent }) =>
        textContent)).toEqual([ 'System default', 'Headphones' ])

    fireEvent.change(field, { target: { value: 'id of Headphones' }})
    await act(async () =>
      devices.have())
    expect(field).toHaveDisplayValue('Headphones (not connected)')
  })

  it('takes a theme from a file, and says so when it is not one', async () => {
    renderWithProviders(
      <SettingsView />
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), { target: { value: 'custom' }})

    const editor    = within(screen.getByRole('region', { name: 'Custom theme' }))
    const importing = () =>
      fireEvent.click(editor.getByRole('button', { name: 'Import' }))

    await chooseFiles(importing, textFile('mine.json', JSON.stringify({ name: 'Mine', background: '#102030', foreground: '#ffffff', accent: '#ff8800' })))
    expect(editor.getAllByDisplayValue('#ff8800')[0]).toBeInTheDocument()

    await chooseFiles(importing, textFile('notes.json', 'not a theme'))
    expect(noticeStore.getSnapshot().at(-1)).toMatchObject({ tone: 'error', message: 'notes.json is not a theme file' })
    expect(editor.getAllByDisplayValue('#ff8800')[0]).toBeInTheDocument()
  })

  it('offers the theme editor while the custom theme is the one in use', () => {
    renderWithProviders(
      <SettingsView />
    )
    expect(screen.queryByRole('heading', { name: 'Custom theme' })).toBeNull()

    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), { target: { value: 'custom' }})

    expect(screen.getByLabelText(/main background/i)).toHaveAttribute('type', 'color')
    expect(screen.getByRole('slider', { name: /border intensity/i })).toHaveValue('0.35')
    expect(screen.getByRole('slider', { name: /hover intensity/i })).toHaveValue('0.45')
    expect(screen.getByRole('slider', { name: /focus intensity/i })).toHaveValue('0.6')
  })

  it('offers the track table columns, sharing one config with the header menu', () => {
    renderWithProviders(
      <SettingsView />
    )

    const columns = screen.getByRole('group', { name: 'Track list columns' })

    // Title is `fixed`: it is listed so the set reads as complete, but the
    // table has to keep a column that names the row.
    expect(within(columns).getByRole('checkbox', { name: 'Title' })).toBeDisabled()

    const year = within(columns).getByRole('checkbox', { name: 'Year' })
    expect(year).not.toBeChecked()

    fireEvent.click(year)
    expect(year).toBeChecked()
    flushStorage()
    expect(localStorage.getItem('desktop-audio-column-config')).toContain('"year"')

    fireEvent.click(within(columns).getByRole('button', { name: 'Reset Columns' }))
    expect(within(columns).getByRole('checkbox', { name: 'Year' })).not.toBeChecked()
  })
})
