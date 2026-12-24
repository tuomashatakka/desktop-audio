import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useSettings, withEqGain } from '../../../src/app/contexts'
import { EqPresets } from '../../../src/app/components/composite/EqPresets'
import { noticeStore } from '../../../src/app/services/notices'
import { EQ_PRESETS } from '../../../src/app/services/eqPresets'
import { renderWithProviders } from '../../helpers/renderWithProviders'


let settings: ReturnType<typeof useSettings>

function Probe () {
  settings = useSettings()
  return null
}

function setUp () {
  renderWithProviders(
    <>
      <Probe />
      <EqPresets />
    </>
  )
}

const select = () =>
  screen.getByRole('combobox', { name: 'Equaliser preset' })

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name, hidden: true }))

const draw = () =>
  act(() =>
    settings.updateDsp(dsp =>
      withEqGain(dsp, 2, 7.5)))

function save (name: string) {
  press('Save this curve…')

  const field = screen.getByPlaceholderText('Name…')
  fireEvent.change(field, { target: { value: name }})
  fireEvent.submit(field.closest('form') as HTMLFormElement)
}

describe('EqPresets', () => {
  it('starts flat, and puts a curve in place to be heard', () => {
    setUp()
    expect(select()).toHaveDisplayValue('Flat')
    expect(settings.dsp.eq.on).toBe(false)

    fireEvent.change(select(), { target: { value: 'Warm' }})
    expect(select()).toHaveDisplayValue('Warm')
    expect(settings.dsp.eq).toEqual({ on:    true,
      gains: EQ_PRESETS.find(({ name }) =>
        name === 'Warm')?.gains })
  })

  it('keeps what was drawn under a name, even one that is taken by the app', () => {
    setUp()
    draw()
    expect(select()).toHaveDisplayValue('As drawn')
    save('Warm')
    expect(select()).toHaveDisplayValue('Warm')
    expect(settings.eqPresets).toEqual([{ name: 'Warm', gains: settings.dsp.eq.gains }])

    fireEvent.change(select(), { target: { value: 'Warm' }})
    expect(settings.dsp.eq.gains[2]).not.toBe(7.5)
    fireEvent.change(select(), { target: { value: 'own:Warm' }})
    expect(settings.dsp.eq.gains[2]).toBe(7.5)
  })

  it('deletes one, and thinks better of it', () => {
    setUp()
    draw()
    save('Mine')
    press('Delete “Mine”')
    expect(settings.eqPresets).toEqual([])

    // Taking it back leaves alone what was saved since.
    draw()
    save('Later')
    act(() =>
      noticeStore.getSnapshot().at(-1)?.action?.onSelect())
    expect(settings.eqPresets.map(({ name }) =>
      name)).toEqual([ 'Later', 'Mine' ])
  })
})
